import type { FastifyInstance } from 'fastify';
import { verifyAuthToken } from '../crypto.js';
import {
  getRequestClientIp,
  isAllowedCorsOrigin,
  isSameOriginWs,
  type ServerContext,
  type WsClient,
} from '../context.js';

export function registerWsRoutes(app: FastifyInstance, ctx: ServerContext) {
  const {
    db,
    wsClients,
    runningSeatsBySession,
    focusStateBySession,
    guardStateBySession,
    broadcastDashboard,
  } = ctx;

  // ============================================================================
  // WebSocket 实时通道（IF-05 课堂事件推送 / IF-08 求助 / IF-09 看板推送）
  // ============================================================================
  app.get('/ws', { websocket: true }, (socket, req) => {
    // P0-1 / P0-7 / P1-5：WebSocket 升级握手严格校验 Origin（仅受信任代理 peer 才读取 X-Forwarded-Host 最右段），阻断跨站 WebSocket 劫持（CSWSH）
    const originHeader = req.headers.origin;
    if (
      typeof originHeader === 'string' &&
      originHeader.trim() !== '' &&
      !isSameOriginWs(originHeader, req, ctx.trustProxyConfig) &&
      !isAllowedCorsOrigin(originHeader)
    ) {
      socket.close?.(1008, 'Forbidden Origin');
      return;
    }

    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const role: WsClient['role'] =
      q.role === 'teacher' || q.role === 'admin' || q.role === 'showcase' || q.role === 'agent' ? q.role : 'student';
    const seatCapacity = db.getSeatCapacity();
    let authUid: string | undefined;

    // 教师/管理员/大屏展演 WebSocket 必须携带有效且未吊销的签名 Token（SV-11 / NF-07 / P1-13）
    if (role === 'teacher' || role === 'admin' || role === 'showcase') {
      const authHeader = req.headers.authorization;
      const rawTok = q.token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '');
      const verified = rawTok ? verifyAuthToken(rawTok, db.getConfig().token_secret_hex) : null;
      const dbUser = verified
        ? (db.db
            .prepare('SELECT active, token_version FROM users WHERE uid = ? AND role = ?')
            .get(verified.uid, verified.role) as { active: number; token_version: number } | undefined)
        : undefined;
      const tokenVersionValid = Boolean(
        verified && dbUser?.active && typeof verified.tv === 'number' && verified.tv === Number(dbUser.token_version),
      );
      // SV-11：大屏展演看板推送包含学生姓名与作品运行态，仅允许教师角色接入
      const roleAllowed =
        role === 'showcase'
          ? Boolean(tokenVersionValid && verified!.role === 'teacher')
          : Boolean(tokenVersionValid && verified!.role === role);
      if (!roleAllowed) {
        socket.close?.(1008, 'Unauthorized');
        return;
      }
      authUid = verified!.uid;
    }

    const rawSeatNo = q.seat_no !== undefined && q.seat_no !== '' ? Number(q.seat_no) : undefined;
    if (rawSeatNo !== undefined && (!Number.isInteger(rawSeatNo) || rawSeatNo < 1 || rawSeatNo > seatCapacity)) {
      socket.close?.(1008, 'Invalid seat_no');
      return;
    }
    const sessionId = q.session_id || undefined;
    const clientVersion = q.client_version || null;
    const macAddress = q.mac ? q.mac.trim().toUpperCase() : null;
    let studentClaimToken = q.claim_token ? q.claim_token.trim() : '';

    // P0-6 / P2-1：学生端 WebSocket 只要携带 session_id 或 seat_no，必须同时提供两者并通过 Fail-Closed claim_token 校验
    if (role === 'student' && (sessionId || rawSeatNo !== undefined)) {
      if (!sessionId || rawSeatNo === undefined || !ctx.verifySeatClaimToken(sessionId, rawSeatNo, studentClaimToken)) {
        socket.close?.(1008, 'Unauthorized');
        return;
      }
    }

    const peerIp = getRequestClientIp(req);
    const isLoopbackPeer = peerIp === '127.0.0.1' || peerIp === '::1';

    const resolveAuthorizedAgentSeat = (
      requestedSeat?: number,
      requestedMac?: string | null,
    ): { ok: true; seatNo: number | undefined } | { ok: false; reason: string } => {
      const cap = db.getSeatCapacity();
      if (requestedSeat !== undefined && (!Number.isInteger(requestedSeat) || requestedSeat < 1 || requestedSeat > cap)) {
        return { ok: false, reason: 'Invalid agent seat_no' };
      }
      if (isLoopbackPeer) {
        if (requestedSeat !== undefined) return { ok: true, seatNo: requestedSeat };
        if (requestedMac) {
          const reg = db.db
            .prepare('SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?')
            .get(requestedMac) as { seat_no: number } | undefined;
          if (reg && Number(reg.seat_no) >= 1 && Number(reg.seat_no) <= cap) {
            return { ok: true, seatNo: Number(reg.seat_no) };
          }
        }
        return { ok: true, seatNo: undefined };
      }

      const byIp = peerIp
        ? (db.db.prepare('SELECT seat_no FROM seat_registry WHERE ip_address = ?').get(peerIp) as
            | { seat_no: number }
            | undefined)
        : undefined;
      if (byIp) {
        const ipSeat = Number(byIp.seat_no);
        if (ipSeat < 1 || ipSeat > cap) return { ok: false, reason: 'Agent seat out of range' };
        if (requestedSeat !== undefined && requestedSeat !== ipSeat) {
          return { ok: false, reason: 'Agent seat does not match registered peer IP' };
        }
        return { ok: true, seatNo: ipSeat };
      }

      if (db.productionMode) {
        return { ok: false, reason: 'Unregistered agent peer IP' };
      }

      // 开发/测试模式：若目标座位未登记固定 IP，允许绑定，但禁止冒充已登记其他 IP 的座位
      let candidateSeat = requestedSeat;
      if (candidateSeat === undefined && requestedMac) {
        const reg = db.db
          .prepare('SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?')
          .get(requestedMac) as { seat_no: number } | undefined;
        if (reg) candidateSeat = Number(reg.seat_no);
      }
      if (candidateSeat !== undefined) {
        if (candidateSeat < 1 || candidateSeat > cap) return { ok: false, reason: 'Agent seat out of range' };
        const seatReg = db.db
          .prepare('SELECT ip_address FROM seat_registry WHERE seat_no = ?')
          .get(candidateSeat) as { ip_address: string | null } | undefined;
        if (seatReg?.ip_address && seatReg.ip_address !== peerIp) {
          return { ok: false, reason: 'Cross-seat agent IP mismatch' };
        }
      }
      return { ok: true, seatNo: candidateSeat };
    };

    let resolvedSeatNo = rawSeatNo;
    if (role === 'agent') {
      const agentCheck = resolveAuthorizedAgentSeat(rawSeatNo, macAddress);
      if (!agentCheck.ok) {
        socket.close?.(1008, agentCheck.reason);
        return;
      }
      resolvedSeatNo = agentCheck.seatNo;
    }

    const client: WsClient = {
      socket,
      role,
      uid: authUid,
      seatNo: resolvedSeatNo,
      sessionId,
      claimToken: role === 'student' ? studentClaimToken : undefined,
      clientVersion,
      macAddress,
    };
    wsClients.add(client);

    socket.on('error', () => {
      wsClients.delete(client);
    });

    if (role === 'student' && sessionId && resolvedSeatNo) {
      // P1-13：已认证学生 WS 连接/重连后即刻下发权威课堂管控态快照，防止断网漏收黑屏/锁键鼠/专注锁/切单元/下课事件
      ctx.sendStudentSessionStateSync(client);
      broadcastDashboard(sessionId);
    } else if (role === 'agent' && resolvedSeatNo) {
      const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
        | { session_id: string }
        | undefined;
      if (act) broadcastDashboard(act.session_id);
    }

    socket.on('message', (raw: { toString(): string }) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'register') {
          // P0-7：严格仅允许 student 角色发送学生态帧，彻底阻断 role=agent 绕过 claim_token
          if (client.role !== 'student') {
            socket.close?.(1008, 'Forbidden');
            return;
          }
          const nextSeatNo = typeof msg.seat_no === 'number' ? msg.seat_no : client.seatNo;
          const nextSessionId =
            typeof msg.session_id === 'string' && msg.session_id.trim()
              ? msg.session_id.trim()
              : client.sessionId;
          const nextClaimToken = typeof msg.claim_token === 'string' ? msg.claim_token.trim() : studentClaimToken;
          const cap = db.getSeatCapacity();
          if (nextSeatNo !== undefined && (!Number.isInteger(nextSeatNo) || nextSeatNo < 1 || nextSeatNo > cap)) {
            socket.close?.(1008, 'Invalid seat_no');
            return;
          }
          // P2-1：严禁在无有效 session_id + claim_token 时绑定 seat_no 或 session_id
          if (nextSeatNo !== undefined || nextSessionId) {
            if (!nextSessionId || nextSeatNo === undefined || !ctx.verifySeatClaimToken(nextSessionId, nextSeatNo, nextClaimToken)) {
              socket.close?.(1008, 'Unauthorized');
              return;
            }
          }
          studentClaimToken = nextClaimToken;
          client.claimToken = nextClaimToken;
          client.seatNo = nextSeatNo;
          client.sessionId = nextSessionId;
          if (typeof msg.client_version === 'string') client.clientVersion = msg.client_version;
          if (msg.client_platform === 'desktop' || msg.client_platform === 'web') {
            client.clientPlatform = msg.client_platform;
          }
          if (typeof msg.os_guard_active === 'boolean') {
            client.osGuardActive = msg.os_guard_active;
          }
          if (client.sessionId && client.seatNo && (client.clientPlatform || typeof msg.os_guard_active === 'boolean')) {
            let gMap = guardStateBySession.get(client.sessionId);
            if (!gMap) {
              gMap = new Map();
              guardStateBySession.set(client.sessionId, gMap);
            }
            const prev = gMap.get(client.seatNo) ?? { osGuardActive: false, clientPlatform: null };
            gMap.set(client.seatNo, {
              osGuardActive: typeof msg.os_guard_active === 'boolean' ? msg.os_guard_active : prev.osGuardActive,
              clientPlatform: client.clientPlatform ?? prev.clientPlatform,
            });
          }
          if (client.sessionId && client.seatNo !== undefined) {
            // P1-13：register 认证完成后立即下发权威课堂管控态快照
            ctx.sendStudentSessionStateSync(client);
          }
          if (client.sessionId) broadcastDashboard(client.sessionId);
        } else if (msg.type === 'agent_register') {
          if (client.role !== 'agent') {
            socket.close?.(1008, 'Forbidden');
            return;
          }
          const reqSeat = typeof msg.seat_no === 'number' ? msg.seat_no : undefined;
          const reqMac = typeof msg.mac_address === 'string' ? msg.mac_address.trim().toUpperCase() : client.macAddress;
          const agentCheck = resolveAuthorizedAgentSeat(reqSeat, reqMac);
          if (!agentCheck.ok) {
            socket.close?.(1008, agentCheck.reason);
            return;
          }
          if (agentCheck.seatNo !== undefined) client.seatNo = agentCheck.seatNo;
          if (reqMac) client.macAddress = reqMac;
          if (typeof msg.hostname === 'string') client.hostname = msg.hostname.slice(0, 128);
          const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
            | { session_id: string }
            | undefined;
          if (act) broadcastDashboard(act.session_id);
        } else if (msg.type === 'guard_state') {
          if (client.role !== 'student') {
            socket.close?.(1008, 'Forbidden');
            return;
          }
          if (!client.sessionId || !client.seatNo) return;
          if (!ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
          let gMap = guardStateBySession.get(client.sessionId);
          if (!gMap) {
            gMap = new Map();
            guardStateBySession.set(client.sessionId, gMap);
          }
          const prev = gMap.get(client.seatNo) ?? { osGuardActive: false, clientPlatform: null };
          const nextPlatform =
            msg.client_platform === 'desktop' || msg.client_platform === 'web'
              ? msg.client_platform
              : prev.clientPlatform;
          gMap.set(client.seatNo, {
            osGuardActive: typeof msg.os_guard_active === 'boolean' ? msg.os_guard_active : prev.osGuardActive,
            clientPlatform: nextPlatform,
          });
          broadcastDashboard(client.sessionId);
        } else if (msg.type === 'running_state') {
          if (client.role !== 'student') {
            socket.close?.(1008, 'Forbidden');
            return;
          }
          if (!client.sessionId || !client.seatNo) return;
          if (!ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
          let set = runningSeatsBySession.get(client.sessionId);
          if (!set) {
            set = new Set();
            runningSeatsBySession.set(client.sessionId, set);
          }
          if (msg.running) set.add(client.seatNo);
          else set.delete(client.seatNo);
          broadcastDashboard(client.sessionId);
        } else if (msg.type === 'focus_state') {
          if (client.role !== 'student') {
            socket.close?.(1008, 'Forbidden');
            return;
          }
          if (!client.sessionId || !client.seatNo) return;
          if (!ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
          let fMap = focusStateBySession.get(client.sessionId);
          if (!fMap) {
            fMap = new Map();
            focusStateBySession.set(client.sessionId, fMap);
          }
          const prev = fMap.get(client.seatNo) ?? { focused: true, awayCount: 0 };
          const nextFocused = Boolean(msg.focused);
          const nextAwayCount = !nextFocused && prev.focused ? prev.awayCount + 1 : prev.awayCount;
          fMap.set(client.seatNo, { focused: nextFocused, awayCount: nextAwayCount });
          broadcastDashboard(client.sessionId);
        }
      } catch {
        // ignore malformed frames
      }
    });

    socket.on('close', () => {
      wsClients.delete(client);
      if (client.role === 'student' && client.sessionId && client.seatNo) {
        // P3：避免旧断开的学生 WS 误清空新重连/接管该座位的运行态
        const hasAnotherLiveOwner = Array.from(wsClients).some(
          (other) =>
            other.role === 'student' &&
            other.sessionId === client.sessionId &&
            other.seatNo === client.seatNo &&
            other.socket.readyState === 1,
        );
        if (!hasAnotherLiveOwner) {
          runningSeatsBySession.get(client.sessionId)?.delete(client.seatNo);
        }
        broadcastDashboard(client.sessionId);
      } else if (client.role === 'agent' && client.seatNo) {
        const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
          | { session_id: string }
          | undefined;
        if (act) broadcastDashboard(act.session_id);
      }
    });
  });
}
