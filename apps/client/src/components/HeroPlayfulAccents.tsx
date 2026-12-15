import React from 'react';

interface HeroSparkEffectProps {
  sparkBurstKey: number;
}

/**
 * 悬浮液态玻璃科创微件（位于 z-[15] 安全留白区）：
 * 放大为饱满通透的 3D 玻璃气泡/宝石牌，内置多色渐变与高光质感的可爱科创角色
 * （Blockly 彩橙积木、MicroDuck 萌鸭、Go2 挥爪机器狗、风火轮旋转星芒），
 * 搭配轻柔摇曳呼吸、指针景深视差与悬停/点按灵动回弹。
 */
export const HeroFloatingCharms: React.FC = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[15] overflow-hidden select-none">
    {/* 1. 左上空域：Blockly 3D 彩橙积木拼块玻璃牌 */}
    <div className="yq-parallax-a absolute left-[4.5%] top-[4.5%] hidden md:block xl:left-[7%] 2xl:left-[9%]">
      <div className="yq-charm-drift-a">
        <div className="yq-glass-charm yq-glass-charm-warm pointer-events-auto flex size-[66px] -rotate-6 items-center justify-center rounded-[22px] lg:size-[74px] xl:size-[80px] xl:rounded-[24px]">
          <svg viewBox="0 0 48 48" className="yq-charm-svg size-[42px] lg:size-[48px] xl:size-[52px]" fill="none">
            <defs>
              <linearGradient id="yqBlockFill" x1="8" y1="8" x2="40" y2="40" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FB923C" />
                <stop offset="55%" stopColor="#EA5B18" />
                <stop offset="100%" stopColor="#C2410C" />
              </linearGradient>
              <linearGradient id="yqBlockShine" x1="12" y1="10" x2="28" y2="22" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="rgba(255,255,255,0.75)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0)" />
              </linearGradient>
            </defs>
            {/* 底部柔影 */}
            <ellipse cx="24" cy="40" rx="13" ry="2.6" fill="rgba(154, 52, 18, 0.22)" />
            {/* Blockly 积木立体主体 */}
            <path
              d="M9 15.5C9 12.74 11.24 10.5 14 10.5H17.6C18.2 8.2 20.28 6.5 22.8 6.5C25.32 6.5 27.4 8.2 28 10.5H34C36.76 10.5 39 12.74 39 15.5V32.5C39 35.26 36.76 37.5 34 37.5H28C27.4 35.3 25.32 33.7 22.8 33.7C20.28 33.7 18.2 35.3 17.6 37.5H14C11.24 37.5 9 35.26 9 32.5V15.5Z"
              fill="url(#yqBlockFill)"
              stroke="rgba(255, 255, 255, 0.72)"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* 顶部玻璃高光弧 */}
            <path
              d="M12.5 14.8C12.5 13.7 13.4 12.8 14.5 12.8H32.5"
              stroke="url(#yqBlockShine)"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            {/* 积木内置运行播放三角与代码点 */}
            <circle cx="17.5" cy="23.5" r="2.6" fill="#FFFFFF" fillOpacity="0.95" />
            <circle cx="17.5" cy="23.5" r="1.1" fill="#2563EB" />
            <path d="M23.5 19.8L31.5 23.5L23.5 27.2V19.8Z" fill="#FFFFFF" fillOpacity="0.95" />
          </svg>
        </div>
      </div>
    </div>

    {/* 2. 左侧手上方空域：MicroDuck 萌鸭透明玻璃球 */}
    <div className="yq-parallax-b absolute left-[12.5%] top-[20.5%] hidden lg:block xl:left-[14.5%] 2xl:left-[17%]">
      <div className="yq-charm-drift-b">
        <div className="yq-glass-charm yq-glass-charm-cool pointer-events-auto flex size-[66px] rotate-6 items-center justify-center rounded-full lg:size-[74px] xl:size-[78px]">
          <svg viewBox="0 0 48 48" className="yq-charm-svg size-[42px] lg:size-[48px] xl:size-[52px]" fill="none">
            <defs>
              <linearGradient id="yqDuckBody" x1="12" y1="10" x2="34" y2="39" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="55%" stopColor="#DBEAFE" />
                <stop offset="100%" stopColor="#93C5FD" />
              </linearGradient>
              <linearGradient id="yqDuckBeak" x1="27" y1="17" x2="38" y2="23" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FB923C" />
                <stop offset="100%" stopColor="#EA5B18" />
              </linearGradient>
            </defs>
            {/* 小机械脚丫 */}
            <path d="M19 36.5V39.5M16.5 39.5H21.2M26.5 36.5V39.5M24.2 39.5H29" stroke="#EA5B18" strokeWidth="2.2" strokeLinecap="round" />
            {/* 橘黄小鸭扁嘴 */}
            <path
              d="M27.5 17.2L36.2 18.4C37.6 18.6 37.6 21.2 36.1 21.6L27.5 22.8Z"
              fill="url(#yqDuckBeak)"
              stroke="#FFFFFF"
              strokeWidth="1"
              strokeLinejoin="round"
            />
            {/* MicroDuck 圆润陶瓷机身 */}
            <path
              d="M19.8 11.2C25.2 11.2 29.2 14.9 29.2 20C29.2 21.4 28.8 22.7 28.2 23.8C32.2 24.4 35.4 27.2 35.4 31.2C35.4 35 32.3 37.4 27.6 37.4H18.4C14.1 37.4 11.4 34.6 11.4 30.8C11.4 27.4 13.5 24.7 15.8 23.3C14.2 21.8 13.4 19.6 13.7 17C14.2 13.5 16.7 11.2 19.8 11.2Z"
              fill="url(#yqDuckBody)"
              stroke="#3B82F6"
              strokeOpacity="0.5"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            {/* 头部软高光 */}
            <path d="M16.8 15C17.8 13.6 19.4 13 21.2 13.2" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            {/* 扑闪小翅膀 */}
            <path
              d="M16.8 27.5C19.5 26.8 22.6 28.3 23.2 30.8C21.2 32.5 17.5 32 16 29.8"
              fill="rgba(59, 130, 246, 0.22)"
              stroke="#2563EB"
              strokeOpacity="0.55"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            {/* 可爱腮红与灵动高光大眼 */}
            <circle cx="24.2" cy="21" r="1.7" fill="#FB923C" fillOpacity="0.48" />
            <circle cx="22.4" cy="17.2" r="2.2" fill="#0F172A" />
            <circle cx="23.1" cy="16.5" r="0.8" fill="#FFFFFF" />
          </svg>
        </div>
      </div>
    </div>

    {/* 3. 右上空域（严格避让机械臂）：Go2 跃动四足萌犬玻璃牌 */}
    <div className="yq-parallax-b absolute right-[15.5%] top-[3%] hidden md:block xl:right-[17.5%] 2xl:right-[19.5%]">
      <div className="yq-charm-drift-c">
        <div className="yq-glass-charm yq-glass-charm-cool pointer-events-auto flex size-[66px] rotate-[6deg] items-center justify-center rounded-[22px] lg:size-[74px] xl:size-[80px] xl:rounded-[24px]">
          <svg viewBox="0 0 48 48" className="yq-charm-svg size-[42px] lg:size-[48px] xl:size-[52px]" fill="none">
            <defs>
              <linearGradient id="yqGo2Shell" x1="10" y1="16" x2="34" y2="30" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#CBD5E1" />
              </linearGradient>
            </defs>
            {/* 后左腿与前左腿（站立支撑） */}
            <path d="M15.2 26.5L13 36.2M26.5 26.5L27.5 36.2" stroke="#334155" strokeWidth="2.8" strokeLinecap="round" />
            {/* 小橘尾 */}
            <path d="M11.5 21.8L8.2 18.6" stroke="#EA5B18" strokeWidth="2.6" strokeLinecap="round" />
            {/* 机甲躯干 */}
            <rect
              x="11"
              y="19.5"
              width="20.5"
              height="8.8"
              rx="4.4"
              fill="url(#yqGo2Shell)"
              stroke="#475569"
              strokeOpacity="0.45"
              strokeWidth="1.2"
            />
            {/* 活力橙色背脊与关节 */}
            <rect x="16.5" y="21.2" width="8.5" height="3.2" rx="1.6" fill="#EA5B18" fillOpacity="0.85" />
            {/* 抬起打招呼的可爱前右爪 */}
            <path d="M29 25.5L34.5 29.8L37 27.6" stroke="#1E293B" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="37" cy="27.6" r="1.8" fill="#EA5B18" />
            {/* 倾斜小脑袋 + 亮青色激光笑眼 */}
            <g transform="rotate(-8 32 16)">
              <rect x="26.5" y="12" width="12" height="8.5" rx="3.4" fill="#1E293B" />
              <rect x="28" y="13.5" width="9" height="4.4" rx="2" fill="#0F172A" />
              <circle cx="30.8" cy="15.7" r="1.4" className="yq-go2-eye" fill="#38BDF8" />
              <circle cx="34.8" cy="15.7" r="1.4" className="yq-go2-eye" fill="#38BDF8" />
            </g>
          </svg>
        </div>
      </div>
    </div>

    {/* 4. 右侧机械臂下方透光空域：风火轮旋转星芒涡轮 */}
    <div className="yq-parallax-a absolute right-[6.5%] top-[45.5%] hidden lg:block xl:right-[8.5%] 2xl:right-[11%]">
      <div className="yq-charm-drift-d">
        <div className="yq-glass-charm yq-glass-charm-warm pointer-events-auto flex size-[62px] -rotate-6 items-center justify-center rounded-full lg:size-[70px] xl:size-[74px]">
          <svg viewBox="0 0 48 48" className="yq-charm-svg size-[40px] lg:size-[44px] xl:size-[48px]" fill="none">
            <defs>
              <linearGradient id="yqStarGem" x1="16" y1="14" x2="32" y2="34" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FBBF24" />
                <stop offset="55%" stopColor="#EA5B18" />
                <stop offset="100%" stopColor="#C2410C" />
              </linearGradient>
            </defs>
            {/* 缓慢旋动的外环能量叶片 */}
            <g className="yq-wheel-spin">
              <circle cx="24" cy="24" r="16.5" stroke="#3B82F6" strokeOpacity="0.45" strokeWidth="2" strokeDasharray="7 5" />
              <circle cx="24" cy="24" r="12.5" stroke="#EA5B18" strokeOpacity="0.35" strokeWidth="1.6" strokeDasharray="4 4" />
              <circle cx="24" cy="7.5" r="2.1" fill="#3B82F6" />
              <circle cx="24" cy="40.5" r="2.1" fill="#EA5B18" />
            </g>
            {/* 中心立体闪亮星芒 */}
            <path
              d="M24 12.2L26.9 21.1L35.8 24L26.9 26.9L24 35.8L21.1 26.9L12.2 24L21.1 21.1Z"
              fill="url(#yqStarGem)"
              stroke="#FFFFFF"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <circle cx="24" cy="24" r="2.8" fill="#FFFFFF" fillOpacity="0.92" />
          </svg>
        </div>
      </div>
    </div>
  </div>
);

/**
 * 指尖触碰处的交互式能量火花（方案 1）：
 * 以精确 0×0 原点对齐指尖间隙，确保暖金核心、双圈呼吸光波、微粒与涟漪完全同心。
 */
export const HeroSparkEffect: React.FC<HeroSparkEffectProps> = ({ sparkBurstKey }) => (
  <div
    aria-hidden="true"
    className="yq-spark-anchor pointer-events-none absolute left-[49.65%] top-[42.17%] z-20 size-0"
  >
    {/* 同心暖金呼吸光晕核心 */}
    <span className="yq-spark-aura absolute left-1/2 top-1/2 size-10 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.95)_0%,rgba(253,186,116,0.42)_44%,transparent_72%)] sm:size-14" />

    {/* 同心轻扩散呼吸光波环 */}
    <span className="yq-spark-ring-1 absolute left-1/2 top-1/2 size-16 rounded-full border border-[#FDBA74]/60 sm:size-24" />
    <span className="yq-spark-ring-2 absolute left-1/2 top-1/2 size-24 rounded-full border border-[#93C5FD]/50 sm:size-36" />

    {/* 四颗极其克制的悬浮微光星尘 */}
    <span className="yq-spark-mote yq-spark-mote-1" />
    <span className="yq-spark-mote yq-spark-mote-2" />
    <span className="yq-spark-mote yq-spark-mote-3" />
    <span className="yq-spark-mote yq-spark-mote-4" />

    {/* 孩子轻点画面或指尖时触发的瞬态暖橙能量涟漪 */}
    {sparkBurstKey > 0 && (
      <span
        key={sparkBurstKey}
        className="yq-spark-burst absolute left-1/2 top-1/2 size-20 rounded-full border-2 border-[#EA5B18]/65 shadow-[0_0_24px_rgba(253,186,116,0.65)] sm:size-28"
      />
    )}
  </div>
);
