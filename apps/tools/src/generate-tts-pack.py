#!/usr/bin/env python3
"""
YQ Arena 教育版 · 离线自然人声语音包构建脚本（NF-06 / ST-03）

用途：
  在构建期一次性从 packages/shared 与 packages/curriculum 提取全部去重文本片段
  （48 个课程单元绘本故事、今日目标、安全规则、四格原理循环、核心原理、课前预测、
  35 块积木说明、全部 E101–E501 学生提示、课堂播报语、以及 1–120 秒时长播报），
  批量生成高清晰度静态 MP3 离线语音包与 manifest.json，写入：
    apps/client/public/audio/tts/

  运行时客户端 100% 本地局域网加载，零外网请求。

合规说明（NF-09）：
  - 本脚本仅在开发/构建期运行，不引入任何 GPL/AGPL 运行时依赖到 package.json。
  - `--engine edge` 生成的神经网络语音仅用于内部原型测试与体验验收；
    正式进校商用交付时，请替换为：
      1) 商用授权语音服务（Azure AI Speech / 阿里云 / 科大讯飞）或
      2) 开源 Apache-2.0 本地模型（Sherpa-ONNX + Kokoro-82M-v1.1-zh）或
      3) 真人教师棚录音频（保持 manifest.json 的 key -> filename.mp3 映射即可）。
  - `--engine say` 调用 macOS 本机离线 AVSpeechSynthesizer（零联网）。

示例：
  uvx --with edge-tts python3 apps/tools/src/generate-tts-pack.py --engine edge --voices xiaoxiao,xiaoyi,yunxi --force
  python3 apps/tools/src/generate-tts-pack.py --engine say --voices tingting
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = ROOT / "apps" / "client" / "public" / "audio" / "tts"

EDGE_VOICE_PRESETS = {
    "xiaoxiao": {
        "label": "晓晓（温暖女声）",
        "description": "亲切温柔 · 推荐低龄点读",
        "voice": "zh-CN-XiaoxiaoNeural",
        "rate": "+0%",
        "pitch": "+0Hz",
    },
    "xiaoyi": {
        "label": "晓伊（灵动女声）",
        "description": "明快活泼 · 适合绘本故事",
        "voice": "zh-CN-XiaoyiNeural",
        "rate": "+0%",
        "pitch": "+0Hz",
    },
    "yunxi": {
        "label": "云希（阳光男声）",
        "description": "清晰沉稳 · 适合原理讲解",
        "voice": "zh-CN-YunxiNeural",
        "rate": "+0%",
        "pitch": "+0Hz",
    },
}

SAY_VOICE_PRESETS = {
    "tingting": {
        "label": "婷婷（系统离线女声）",
        "description": "macOS 本地离线合成",
        "voice": "Tingting",
        "rate": "180",
    },
}

UI_EXTRA_PHRASES = [
    "你好呀！我是元企小助手，现在用自然人声为你朗读任务",
    "作品已提交",
    "作品交好啦，你真棒",
    "太棒了，刷新了最好成绩",
    "老师正在呼唤你回到当前任务",
    "请看老师，老师暂停了课堂",
    "老师已恢复课堂，可以继续啦",
    "老师下发了新任务，先看任务卡吧",
    "老师退回了作品，可以继续改一改",
    "下课啦，作品已自动提交",
    "老师已处理你的求助",
    "步骤如下",
    "实验前预测",
    "用时不到1秒",
    "用时超过2分钟",
    "用时超过3分钟",
    "试着改一个数字，再运行看看吧",
]


def normalize_tts_key(text: str) -> str:
    """与 apps/client/src/utils/tts.ts 保持完全一致的归一化规则。"""
    s = re.sub(r"\s+", " ", text.strip())
    s = re.sub(r"。{2,}", "。", s)
    s = re.sub(r"[。！？.!?；;]+$", "", s)
    return s


def phrase_hash(norm_key: str) -> str:
    return hashlib.sha256(norm_key.encode("utf-8")).hexdigest()[:12]


def collect_phrases() -> list[tuple[str, str]]:
    """调用 Node 从编译产物提取全部去重文本，返回 [(norm_key, speak_text), ...]。"""
    js = r"""
import { BLOCK_CATALOG, ERROR_CATALOG, formatErrorMessage } from './packages/shared/dist/index.js';
import { ALL_UNITS } from './packages/curriculum/dist/index.js';

const items = [];
for (const code of Object.keys(ERROR_CATALOG)) {
  items.push(formatErrorMessage(code, 'student'));
}
for (const b of Object.values(BLOCK_CATALOG)) {
  items.push(`${b.label}。${b.ttsText}`);
}
for (const bundle of ALL_UNITS) {
  const u = bundle.task ?? bundle;
  const goal = u.meta.summary ?? u.meta.objectives.join('，');
  items.push(`今日目标：${goal}`);
  items.push(`安全规则：${u.meta.safety}`);
  const lesson = u.meta.lesson;
  if (lesson) {
    items.push(`${lesson.story.title}。${lesson.story.scene_hook}`);
    items.push(`第一步，看与感知：${lesson.loop_breakdown.see}`);
    items.push(`第二步，想与决策：${lesson.loop_breakdown.think}`);
    items.push(`第三步，动与执行：${lesson.loop_breakdown.act}`);
    items.push(`第四步，再看与反馈：${lesson.loop_breakdown.feedback}`);
    for (const c of lesson.concepts ?? []) {
      items.push(`${c.title}。${c.explain}`);
    }
    if (lesson.predict_prompt?.question) {
      items.push(lesson.predict_prompt.question);
    }
  }
}
console.log(JSON.stringify(items));
"""
    raw = subprocess.check_output(
        ["node", "--input-type=module", "-e", js],
        cwd=str(ROOT),
        text=True,
    )
    items: list[str] = json.loads(raw)
    items.extend(UI_EXTRA_PHRASES)
    # 1..120 秒自然播报片段，覆盖 W04 结果弹窗动态用时朗读
    for sec in range(1, 121):
        items.append(f"用时约{sec}秒")

    seen: dict[str, str] = {}
    for text in items:
        norm = normalize_tts_key(text)
        if not norm or norm in seen:
            continue
        # 保留句末标点让神经网络语调自然收尾
        speak = text.strip()
        if not re.search(r"[。！？.!?]$", speak):
            speak += "。"
        seen[norm] = speak
    return list(seen.items())


def polish_mp3(src_path: Path, dst_path: Path, bitrate: str = "48k") -> None:
    """响度均衡、保留自然起音气口并转码为 24kHz 单声道高清晰度 MP3。"""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        shutil.copy2(src_path, dst_path)
        return
    # 柔和去低频轰鸣 + -52dB 保字头去冗余空白 + -16 LUFS 统一响度
    af = (
        "highpass=f=60,"
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-52dB,"
        "areverse,"
        "silenceremove=start_periods=1:start_silence=0.04:start_threshold=-52dB,"
        "areverse,"
        "loudnorm=I=-16:TP=-1.5:LRA=11,"
        "apad=pad_dur=0.035"
    )
    cmd = [
        ffmpeg,
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(src_path),
        "-af",
        af,
        "-c:a",
        "libmp3lame",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-b:a",
        bitrate,
        str(dst_path),
    ]
    subprocess.run(cmd, check=True)
    # 若极短片段裁剪后异常过小，回退为不裁剪版本
    if not dst_path.exists() or dst_path.stat().st_size < 400:
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(src_path),
                "-c:a",
                "libmp3lame",
                "-ar",
                "24000",
                "-ac",
                "1",
                "-b:a",
                bitrate,
                str(dst_path),
            ],
            check=True,
        )


async def generate_edge_voice(
    voice_id: str,
    phrases: list[tuple[str, str]],
    voice_dir: Path,
    concurrency: int,
    bitrate: str,
    force: bool,
) -> tuple[int, int]:
    import edge_tts  # type: ignore

    preset = EDGE_VOICE_PRESETS[voice_id]
    voice_dir.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(concurrency)
    generated = 0
    skipped = 0
    failed: list[str] = []

    with tempfile.TemporaryDirectory(prefix=f"yq_tts_{voice_id}_") as tmp:
        tmp_dir = Path(tmp)

        async def worker(idx: int, norm_key: str, speak_text: str) -> None:
            nonlocal generated, skipped
            fname = f"{phrase_hash(norm_key)}.mp3"
            out_path = voice_dir / fname
            if out_path.exists() and out_path.stat().st_size > 400 and not force:
                skipped += 1
                return
            raw_path = tmp_dir / f"{idx}_{fname}"
            async with sem:
                last_err: Exception | None = None
                for attempt in range(4):
                    try:
                        comm = edge_tts.Communicate(
                            speak_text,
                            voice=preset["voice"],
                            rate=preset["rate"],
                            pitch=preset["pitch"],
                        )
                        await comm.save(str(raw_path))
                        await asyncio.to_thread(polish_mp3, raw_path, out_path, bitrate)
                        raw_path.unlink(missing_ok=True)
                        generated += 1
                        if generated % 40 == 0:
                            print(f"  [{voice_id}] generated {generated} clips...", flush=True)
                        return
                    except Exception as exc:  # noqa: BLE001
                        last_err = exc
                        await asyncio.sleep(0.6 * (attempt + 1))
                failed.append(f"{norm_key}: {last_err}")

        await asyncio.gather(*(worker(i, k, s) for i, (k, s) in enumerate(phrases)))

    if failed:
        print(f"WARNING [{voice_id}] {len(failed)} failures:", file=sys.stderr)
        for line in failed[:10]:
            print("  -", line, file=sys.stderr)
        raise RuntimeError(f"{voice_id} had {len(failed)} failed clips")

    return generated, skipped


def generate_say_voice(
    voice_id: str,
    phrases: list[tuple[str, str]],
    voice_dir: Path,
    bitrate: str,
    force: bool,
) -> tuple[int, int]:
    preset = SAY_VOICE_PRESETS[voice_id]
    voice_dir.mkdir(parents=True, exist_ok=True)
    generated = 0
    skipped = 0
    with tempfile.TemporaryDirectory(prefix=f"yq_say_{voice_id}_") as tmp:
        tmp_dir = Path(tmp)
        for idx, (norm_key, speak_text) in enumerate(phrases):
            fname = f"{phrase_hash(norm_key)}.mp3"
            out_path = voice_dir / fname
            if out_path.exists() and out_path.stat().st_size > 400 and not force:
                skipped += 1
                continue
            aiff_path = tmp_dir / f"{idx}.aiff"
            subprocess.run(
                ["say", "-v", preset["voice"], "-r", preset["rate"], "-o", str(aiff_path), speak_text],
                check=True,
            )
            polish_mp3(aiff_path, out_path, bitrate)
            aiff_path.unlink(missing_ok=True)
            generated += 1
    return generated, skipped


def dir_size_bytes(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*.mp3") if p.is_file())


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate offline Chinese voice pack for YQ Arena Edu.")
    parser.add_argument("--engine", choices=["edge", "say"], default="edge")
    parser.add_argument("--voices", default="xiaoxiao,xiaoyi,yunxi", help="Comma-separated voice ids")
    parser.add_argument("--concurrency", type=int, default=8)
    parser.add_argument("--bitrate", default="48k")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--skip-durations", action="store_true", help="Skip 1..120s duration clips")
    args = parser.parse_args()

    t0 = time.time()
    phrases = collect_phrases()
    if args.skip_durations:
        phrases = [(k, s) for k, s in phrases if not re.fullmatch(r"用时约\d+秒", k)]
    print(f"Collected {len(phrases)} unique normalized phrases.", flush=True)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    voice_ids = [v.strip() for v in args.voices.split(",") if v.strip()]
    voices_meta = []

    for vid in voice_ids:
        vdir = OUT_DIR / vid
        if args.engine == "edge":
            if vid not in EDGE_VOICE_PRESETS:
                raise SystemExit(f"Unknown edge voice: {vid}. Options: {list(EDGE_VOICE_PRESETS)}")
            preset = EDGE_VOICE_PRESETS[vid]
            gen, skip = asyncio.run(
                generate_edge_voice(vid, phrases, vdir, args.concurrency, args.bitrate, args.force)
            )
            source_voice = preset["voice"]
        else:
            if vid not in SAY_VOICE_PRESETS:
                raise SystemExit(f"Unknown say voice: {vid}. Options: {list(SAY_VOICE_PRESETS)}")
            preset = SAY_VOICE_PRESETS[vid]
            gen, skip = generate_say_voice(vid, phrases, vdir, args.bitrate, args.force)
            source_voice = f"macos:{preset['voice']}"

        size_mb = dir_size_bytes(vdir) / (1024 * 1024)
        print(f"Done [{vid}]: generated={gen}, skipped={skip}, size={size_mb:.2f} MB", flush=True)
        voices_meta.append(
            {
                "id": vid,
                "label": preset["label"],
                "description": preset["description"],
                "engine": args.engine,
                "source_voice": source_voice,
                "dir": vid,
                "count": len(phrases),
                "size_bytes": dir_size_bytes(vdir),
            }
        )

    # 清理不再引用的旧文件
    valid_names = {f"{phrase_hash(k)}.mp3" for k, _ in phrases}
    for vid in voice_ids:
        vdir = OUT_DIR / vid
        for f in vdir.glob("*.mp3"):
            if f.name not in valid_names:
                f.unlink()

    manifest = {
        "version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "default_voice": voice_ids[0],
        "voices": voices_meta,
        "phrases": {k: f"{phrase_hash(k)}.mp3" for k, _ in phrases},
    }
    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    total_mb = dir_size_bytes(OUT_DIR) / (1024 * 1024)
    print(
        f"Wrote {manifest_path} ({len(phrases)} phrases, {len(voices_meta)} voices, total {total_mb:.2f} MB) in {time.time() - t0:.1f}s.",
        flush=True,
    )


if __name__ == "__main__":
    main()
