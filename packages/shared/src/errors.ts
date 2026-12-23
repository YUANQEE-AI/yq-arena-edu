import type { Locale } from './i18n.js';

export type ErrorCode =
  | 'E101' | 'E102' | 'E103' | 'E104' | 'E105' | 'E106' | 'E107' | 'E108' | 'E109' | 'E110'
  | 'E200' | 'E201' | 'E202' | 'E203' | 'E204' | 'E205' | 'E206' | 'E207' | 'E208'
  | 'E301' | 'E302'
  | 'E401' | 'E402' | 'E403' | 'E404' | 'E405' | 'E406' | 'E407' | 'E408' | 'E409' | 'E410'
  | 'E501';

export interface ErrorCatalogEntry {
  code: ErrorCode;
  situation: string;
  studentMessage: string | null;
  staffMessage: string | null;
  severity: 'success' | 'info' | 'warning' | 'error';
}

interface LocalizedErrorText {
  situation: string;
  studentMessage: string | null;
  staffMessage: string | null;
}

/**
 * 附录 E　提示文案与错误码（表 E-1）
 * 学生端提示严格遵循 4.3 节低龄规范：简短易懂，语气以鼓励为主。
 */
export const ERROR_CATALOG: Record<ErrorCode, ErrorCatalogEntry> = {
  E101: {
    code: 'E101',
    situation: '找不到服务器',
    studentMessage: '老师的电脑还没准备好，请举手告诉老师',
    staffMessage: '未找到服务器，请检查网络或手工填写地址',
    severity: 'warning',
  },
  E102: {
    code: 'E102',
    situation: '座位已被占用',
    studentMessage: '这个座位已经有同学了，请举手',
    staffMessage: '第 {n} 号座位重复进入',
    severity: 'warning',
  },
  E103: {
    code: 'E103',
    situation: '班级码错误',
    studentMessage: '号码不对，请再看看老师给的数字',
    staffMessage: null,
    severity: 'warning',
  },
  E104: {
    code: 'E104',
    situation: '席位已满',
    studentMessage: '请举手告诉老师',
    staffMessage: '同时在线的座位已达到授权的学生席位',
    severity: 'error',
  },
  E105: {
    code: 'E105',
    situation: '本座无学生',
    studentMessage: '请老师安排座位',
    staffMessage: '第 {n} 号座位未排座',
    severity: 'warning',
  },
  E106: {
    code: 'E106',
    situation: '班级码连续输错',
    studentMessage: '等一分钟再试，或举手告诉老师',
    staffMessage: '第 {n} 号座位班级码连续输错',
    severity: 'warning',
  },
  E107: {
    code: 'E107',
    situation: '教师登录失败或锁定',
    studentMessage: null,
    staffMessage: '账号或密码不对；连续输错 5 次已锁定 5 分钟',
    severity: 'error',
  },
  E108: {
    code: 'E108',
    situation: '教师账号超出授权',
    studentMessage: null,
    staffMessage: '已达到授权的教师账号数',
    severity: 'error',
  },
  E109: {
    code: 'E109',
    situation: '首次设置未完成',
    studentMessage: '请举手告诉老师',
    staffMessage: '请先完成首次设置并导入授权文件',
    severity: 'warning',
  },
  E110: {
    code: 'E110',
    situation: '花名册导入错误',
    studentMessage: null,
    staffMessage: '第 {n} 行学号重复或缺项',
    severity: 'error',
  },
  E200: {
    code: 'E200',
    situation: '完成',
    studentMessage: '完成啦！看看用了多久',
    staffMessage: null,
    severity: 'success',
  },
  E201: {
    code: 'E201',
    situation: '场景加载失败',
    studentMessage: '场景没打开，请举手告诉老师',
    staffMessage: '场景资源缺失或损坏，请重新导入课程包',
    severity: 'error',
  },
  E202: {
    code: 'E202',
    situation: '点位不可达',
    studentMessage: '这个点去不了，换一个点试试',
    staffMessage: null,
    severity: 'warning',
  },
  E203: {
    code: 'E203',
    situation: '碰撞',
    studentMessage: '撞到了，看看红圈标出的位置',
    staffMessage: null,
    severity: 'warning',
  },
  E204: {
    code: 'E204',
    situation: '超时',
    studentMessage: '时间到了，看看机器人停在哪一步',
    staffMessage: null,
    severity: 'warning',
  },
  E205: {
    code: 'E205',
    situation: '抓取失败',
    studentMessage: '没抓到，再调一调高度',
    staffMessage: null,
    severity: 'warning',
  },
  E206: {
    code: 'E206',
    situation: '未完成',
    studentMessage: '程序走完了，离目标还差一点',
    staffMessage: null,
    severity: 'info',
  },
  E207: {
    code: 'E207',
    situation: '中止',
    studentMessage: '这一次没跑完，等老师说开始再试',
    staffMessage: null,
    severity: 'info',
  },
  E208: {
    code: 'E208',
    situation: '装卸位置不对',
    studentMessage: '要先走到装货点或卸货点',
    staffMessage: null,
    severity: 'warning',
  },
  E301: {
    code: 'E301',
    situation: '作品保存失败',
    studentMessage: '先存在这台电脑上，连上后会自动保存',
    staffMessage: '第 {n} 号座位的作品暂存本机',
    severity: 'warning',
  },
  E302: {
    code: 'E302',
    situation: '版本或依赖不兼容',
    studentMessage: null,
    staffMessage: '课程包需要更高的运行环境版本，请先导入更新包',
    severity: 'error',
  },
  E401: {
    code: 'E401',
    situation: '授权无效',
    studentMessage: null,
    staffMessage: '授权文件签名错误，或与服务器序列号不符',
    severity: 'error',
  },
  E402: {
    code: 'E402',
    situation: '课程包未开通',
    studentMessage: null,
    staffMessage: '该课程包未开通，可联系元企另购',
    severity: 'warning',
  },
  E403: {
    code: 'E403',
    situation: '更新包超出年度服务期',
    studentMessage: null,
    staffMessage: '该更新包发布于年度服务期之后，续订后可导入',
    severity: 'error',
  },
  E404: {
    code: 'E404',
    situation: '升级失败已回滚',
    studentMessage: null,
    staffMessage: '升级失败，已回到升级前的版本',
    severity: 'error',
  },
  E405: {
    code: 'E405',
    situation: '授权已到期',
    studentMessage: '授权已到期，请举手告诉老师',
    staffMessage: '授权已到期，暂不能新开课；历史档案仍可查看与导出，导入新授权文件即可恢复',
    severity: 'error',
  },
  E406: {
    code: 'E406',
    situation: '点数不足',
    studentMessage: '课堂点数不足，请举手告诉老师',
    staffMessage: '点数余额不足，请管理员导入充值点卡后再开课',
    severity: 'error',
  },
  E407: {
    code: 'E407',
    situation: '点卡无效或已使用',
    studentMessage: null,
    staffMessage: '点卡无效、已使用过，或与本机序列号不符',
    severity: 'error',
  },
  E408: {
    code: 'E408',
    situation: '时间或计次记录异常',
    studentMessage: '系统校验异常，请告诉老师',
    staffMessage: '系统时间或计次记录异常，已暂停开课，请校准时间后联系技术支持',
    severity: 'error',
  },
  E409: {
    code: 'E409',
    situation: '授权地区不匹配',
    studentMessage: null,
    staffMessage: '授权文件适用地区与当前服务器不符，无法导入',
    severity: 'error',
  },
  E410: {
    code: 'E410',
    situation: '总部远程暂停服务',
    studentMessage: '当前教室服务已暂停，请举手告诉老师',
    staffMessage: '总部已远程锁定本校开课服务，请联系管理员核实',
    severity: 'error',
  },
  E501: {
    code: 'E501',
    situation: '页面已更新',
    studentMessage: '请刷新浏览器获取新版本',
    staffMessage: '系统页面已更新，刷新浏览器即可使用新版',
    severity: 'warning',
  },
};

export const ERROR_CATALOG_I18N: Record<Exclude<Locale, 'zh-CN'>, Record<ErrorCode, LocalizedErrorText>> = {
  'zh-TW': {
    E101: { situation: '找不到伺服器', studentMessage: '老師的電腦還沒準備好，請舉手告訴老師', staffMessage: '未找到伺服器，請檢查網絡或手工填寫地址' },
    E102: { situation: '座位已被佔用', studentMessage: '這個座位已經有同學了，請舉手', staffMessage: '第 {n} 號座位重複進入' },
    E103: { situation: '班級碼錯誤', studentMessage: '號碼不對，請再看看老師給的數字', staffMessage: null },
    E104: { situation: '席位已滿', studentMessage: '請舉手告訴老師', staffMessage: '同時在線的座位已達到授權的學生席位' },
    E105: { situation: '本座無學生', studentMessage: '請老師安排座位', staffMessage: '第 {n} 號座位未排座' },
    E106: { situation: '班級碼連續輸錯', studentMessage: '等一分鐘再試，或舉手告訴老師', staffMessage: '第 {n} 號座位班級碼連續輸錯' },
    E107: { situation: '教師登入失敗或鎖定', studentMessage: null, staffMessage: '帳號或密碼不對；連續輸錯 5 次已鎖定 5 分鐘' },
    E108: { situation: '教師帳號超出授權', studentMessage: null, staffMessage: '已達到授權的教師帳號數' },
    E109: { situation: '首次設定未完成', studentMessage: '請舉手告訴老師', staffMessage: '請先完成首次設定並匯入授權檔案' },
    E110: { situation: '花名冊匯入錯誤', studentMessage: null, staffMessage: '第 {n} 行學號重複或缺項' },
    E200: { situation: '完成', studentMessage: '完成啦！看看用了多久', staffMessage: null },
    E201: { situation: '場景載入失敗', studentMessage: '場景沒打開，請舉手告訴老師', staffMessage: '場景資源缺失或損壞，請重新匯入課程包' },
    E202: { situation: '點位不可達', studentMessage: '這個點去不了，換一個點試試', staffMessage: null },
    E203: { situation: '碰撞', studentMessage: '撞到了，看看紅圈標出的位置', staffMessage: null },
    E204: { situation: '逾時', studentMessage: '時間到了，看看機器人停在哪一步', staffMessage: null },
    E205: { situation: '抓取失敗', studentMessage: '沒抓到，再調一調高度', staffMessage: null },
    E206: { situation: '未完成', studentMessage: '程式跑完了，離目標還差一點', staffMessage: null },
    E207: { situation: '中止', studentMessage: '這一次沒跑完，等老師說開始再試', staffMessage: null },
    E208: { situation: '裝卸位置不對', studentMessage: '要先走到裝貨點或卸貨點', staffMessage: null },
    E301: { situation: '作品儲存失敗', studentMessage: '先存在這台電腦上，連上後會自動儲存', staffMessage: '第 {n} 號座位的作品暫存本機' },
    E302: { situation: '版本或依賴不相容', studentMessage: null, staffMessage: '課程包需要更高的執行環境版本，請先匯入更新包' },
    E401: { situation: '授權無效', studentMessage: null, staffMessage: '授權檔案簽章錯誤，或與伺服器序號不符' },
    E402: { situation: '課程包未開通', studentMessage: null, staffMessage: '該課程包未開通，可聯絡元企另購' },
    E403: { situation: '更新包超出年度服務期', studentMessage: null, staffMessage: '該更新包發佈於年度服務期之後，續訂後可匯入' },
    E404: { situation: '升級失敗已回滾', studentMessage: null, staffMessage: '升級失敗，已回到升級前的版本' },
    E405: { situation: '授權已到期', studentMessage: '授權已到期，請舉手告訴老師', staffMessage: '授權已到期，暫不能新開課；歷史檔案仍可檢視與匯出，匯入新授權檔案即可恢復' },
    E406: { situation: '點數不足', studentMessage: '課堂點數不足，請舉手告訴老師', staffMessage: '點數餘額不足，請管理員匯入儲值點卡後再開課' },
    E407: { situation: '點卡無效或已使用', studentMessage: null, staffMessage: '點卡無效、已使用過，或與本機序號不符' },
    E408: { situation: '時間或計次記錄異常', studentMessage: '系統校驗異常，請告訴老師', staffMessage: '系統時間或計次記錄異常，已暫停開課，請校準時間後聯絡技術支援' },
    E409: { situation: '授權地區不匹配', studentMessage: null, staffMessage: '授權檔案適用地區與目前伺服器不符，無法匯入' },
    E410: { situation: '總部遠端暫停服務', studentMessage: '目前教室服務已暫停，請舉手告訴老師', staffMessage: '總部已遠端鎖定本校開課服務，請聯絡管理員核實' },
    E501: { situation: '頁面已更新', studentMessage: '請重新整理瀏覽器以取得新版本', staffMessage: '系統頁面已更新，重新整理瀏覽器即可使用新版' },
  },
  'pt-PT': {
    E101: { situation: 'Servidor não encontrado', studentMessage: 'O computador do professor ainda não está pronto. Levanta a mão.', staffMessage: 'Servidor não encontrado. Verifica a rede ou introduz o endereço manualmente.' },
    E102: { situation: 'Lugar ocupado', studentMessage: 'Este lugar já está ocupado. Levanta a mão.', staffMessage: 'Entrada duplicada no lugar n.º {n}.' },
    E103: { situation: 'Código da turma incorreto', studentMessage: 'Código errado. Confirma os dígitos com o professor.', staffMessage: null },
    E104: { situation: 'Capacidade esgotada', studentMessage: 'Por favor, levanta a mão e chama o professor.', staffMessage: 'O número de lugares ativos atingiu o limite licenciado.' },
    E105: { situation: 'Lugar sem aluno', studentMessage: 'Pede ao professor para atribuir o teu lugar.', staffMessage: 'O lugar n.º {n} não tem aluno atribuído.' },
    E106: { situation: 'Demasiadas tentativas', studentMessage: 'Espera um minuto ou levanta a mão para pedir ajuda.', staffMessage: 'Código da turma incorreto várias vezes no lugar n.º {n}.' },
    E107: { situation: 'Falha de início de sessão', studentMessage: null, staffMessage: 'Utilizador ou palavra-passe incorretos (bloqueio de 5 min após 5 falhas).' },
    E108: { situation: 'Limite de contas docentes', studentMessage: null, staffMessage: 'Foi atingido o número máximo de contas de professor licenciadas.' },
    E109: { situation: 'Configuração inicial pendente', studentMessage: 'Por favor, levanta a mão e avisa o professor.', staffMessage: 'Conclui primeiro a configuração inicial e importa a licença.' },
    E110: { situation: 'Erro ao importar pauta', studentMessage: null, staffMessage: 'Número de aluno duplicado ou em falta na linha {n}.' },
    E200: { situation: 'Concluído', studentMessage: 'Concluído! Vê quanto tempo demorou.', staffMessage: null },
    E201: { situation: 'Falha ao carregar cenário', studentMessage: 'O cenário não abriu. Levanta a mão e avisa o professor.', staffMessage: 'Recursos do cenário em falta ou corrompidos. Reimporta o pacote curricular.' },
    E202: { situation: 'Ponto inacessível', studentMessage: 'Não dá para chegar a este ponto. Tenta outro.', staffMessage: null },
    E203: { situation: 'Colisão', studentMessage: 'Houve uma colisão! Observa o círculo vermelho.', staffMessage: null },
    E204: { situation: 'Tempo esgotado', studentMessage: 'O tempo acabou. Vê onde o robô parou.', staffMessage: null },
    E205: { situation: 'Falha ao agarrar', studentMessage: 'Não conseguiu agarrar. Ajusta a altura.', staffMessage: null },
    E206: { situation: 'Incompleto', studentMessage: 'O programa terminou, mas falta pouco para o objetivo.', staffMessage: null },
    E207: { situation: 'Interrompido', studentMessage: 'Execução interrompida. Espera pelo sinal do professor.', staffMessage: null },
    E208: { situation: 'Zona de carga incorreta', studentMessage: 'Vai primeiro ao ponto de carga ou descarga.', staffMessage: null },
    E301: { situation: 'Falha ao guardar trabalho', studentMessage: 'Guardado neste PC; será sincronizado ao reconectar.', staffMessage: 'Trabalho do lugar n.º {n} guardado em cache local.' },
    E302: { situation: 'Versão incompatível', studentMessage: null, staffMessage: 'O pacote requer uma versão mais recente do ambiente. Importa a atualização.' },
    E401: { situation: 'Licença inválida', studentMessage: null, staffMessage: 'Assinatura da licença inválida ou número de série do servidor incompatível.' },
    E402: { situation: 'Pacote não ativado', studentMessage: null, staffMessage: 'Este pacote curricular não está ativo na licença atual.' },
    E403: { situation: 'Fora do período de serviço', studentMessage: null, staffMessage: 'Atualização publicada após o termo do serviço anual. Renova para importar.' },
    E404: { situation: 'Atualização revertida', studentMessage: null, staffMessage: 'A atualização falhou e foi revertida para a versão anterior.' },
    E405: { situation: 'Licença expirada', studentMessage: 'A licença expirou. Levanta a mão e avisa o professor.', staffMessage: 'Licença expirada. Não é possível iniciar novas aulas; os registos continuam exportáveis.' },
    E406: { situation: 'Créditos insuficientes', studentMessage: 'Sem créditos suficientes. Avisa o professor.', staffMessage: 'Saldo de créditos insuficiente. Carrega um cartão de créditos antes de abrir aula.' },
    E407: { situation: 'Cartão inválido ou usado', studentMessage: null, staffMessage: 'Cartão de créditos inválido, já utilizado ou incompatível com este servidor.' },
    E408: { situation: 'Anomalia de relógio/contagem', studentMessage: 'Erro de verificação do sistema. Avisa o professor.', staffMessage: 'Anomalia no relógio do sistema ou registo de créditos. Calibra a hora e contacta o suporte.' },
    E409: { situation: 'Região de licença incompatível', studentMessage: null, staffMessage: 'A região da licença não corresponde a este servidor.' },
    E410: { situation: 'Serviço suspenso remotamente pela sede', studentMessage: 'O serviço da sala está suspenso. Levanta a mão e avisa o professor.', staffMessage: 'A sede bloqueou remotamente o serviço de aulas desta escola. Contacta o administrador para verificar.' },
    E501: { situation: 'Página atualizada', studentMessage: 'Atualiza o navegador para obter a nova versão.', staffMessage: 'A interface foi atualizada. Recarrega o navegador para usar a versão mais recente.' },
  },
  'en-US': {
    E101: { situation: 'Server not found', studentMessage: "The teacher's computer isn't ready yet. Raise your hand.", staffMessage: 'Server not found. Check the LAN connection or enter the server address manually.' },
    E102: { situation: 'Seat already taken', studentMessage: 'Someone is already using this seat. Raise your hand.', staffMessage: 'Duplicate login on Seat #{n}.' },
    E103: { situation: 'Invalid class code', studentMessage: 'Wrong code. Check the 4 digits from your teacher.', staffMessage: null },
    E104: { situation: 'Seat limit reached', studentMessage: 'Please raise your hand and ask the teacher.', staffMessage: 'Active seats have reached the licensed classroom capacity.' },
    E105: { situation: 'Seat unassigned', studentMessage: 'Ask your teacher to assign a seat.', staffMessage: 'Seat #{n} has no student assigned.' },
    E106: { situation: 'Too many wrong codes', studentMessage: 'Wait one minute and try again, or raise your hand.', staffMessage: 'Repeated invalid class codes on Seat #{n}.' },
    E107: { situation: 'Login failed or locked', studentMessage: null, staffMessage: 'Invalid username or password (locked for 5 minutes after 5 failed attempts).' },
    E108: { situation: 'Teacher quota reached', studentMessage: null, staffMessage: 'Maximum licensed teacher accounts reached.' },
    E109: { situation: 'Initial setup incomplete', studentMessage: 'Please raise your hand and tell the teacher.', staffMessage: 'Complete initial setup and activate a license first.' },
    E110: { situation: 'Roster import error', studentMessage: null, staffMessage: 'Row {n} has a duplicate or missing student ID.' },
    E200: { situation: 'Completed', studentMessage: 'All done! Check how fast it was.', staffMessage: null },
    E201: { situation: 'Scene failed to load', studentMessage: 'The scene did not open. Raise your hand.', staffMessage: 'Scene assets are missing or corrupted. Re-import the course pack.' },
    E202: { situation: 'Target unreachable', studentMessage: "The robot can't reach that point. Try another one.", staffMessage: null },
    E203: { situation: 'Collision', studentMessage: 'Oops, a bump! Check the red circle.', staffMessage: null },
    E204: { situation: 'Timeout', studentMessage: "Time's up! See where the robot stopped.", staffMessage: null },
    E205: { situation: 'Grasp failed', studentMessage: 'Missed the object. Adjust the pick height.', staffMessage: null },
    E206: { situation: 'Incomplete', studentMessage: 'Program finished, almost at the goal!', staffMessage: null },
    E207: { situation: 'Aborted', studentMessage: 'Run stopped. Wait for the teacher to continue.', staffMessage: null },
    E208: { situation: 'Wrong load/unload point', studentMessage: 'Move to the loading or unloading zone first.', staffMessage: null },
    E301: { situation: 'Failed to save work', studentMessage: 'Saved on this computer; it will sync automatically.', staffMessage: 'Work on Seat #{n} cached locally pending sync.' },
    E302: { situation: 'Incompatible version', studentMessage: null, staffMessage: 'This course pack requires a newer runtime version. Import the update pack first.' },
    E401: { situation: 'Invalid license', studentMessage: null, staffMessage: 'Invalid license signature or server serial mismatch.' },
    E402: { situation: 'Course pack locked', studentMessage: null, staffMessage: 'This course pack is not unlocked on your current license.' },
    E403: { situation: 'Update outside service period', studentMessage: null, staffMessage: 'Update was published after your annual service period ended. Renew to import.' },
    E404: { situation: 'Upgrade rolled back', studentMessage: null, staffMessage: 'Upgrade failed and rolled back to the previous version.' },
    E405: { situation: 'License expired', studentMessage: 'License expired. Please raise your hand.', staffMessage: 'License expired. New classes are paused; past portfolios remain viewable and exportable.' },
    E406: { situation: 'Insufficient points', studentMessage: 'Not enough class points. Tell the teacher.', staffMessage: 'Insufficient point balance. Ask an admin to top up before starting class.' },
    E407: { situation: 'Invalid or used voucher', studentMessage: null, staffMessage: 'Voucher is invalid, already redeemed, or mismatched with this server serial.' },
    E408: { situation: 'Clock or meter anomaly', studentMessage: 'System check issue. Please tell the teacher.', staffMessage: 'System clock or meter record anomaly detected. Sync time and contact support.' },
    E409: { situation: 'License region mismatch', studentMessage: null, staffMessage: 'License region does not match this server.' },
    E410: { situation: 'Service remotely suspended by HQ', studentMessage: 'Classroom service is currently paused. Please raise your hand and tell the teacher.', staffMessage: 'HQ has remotely locked classroom service for this school. Please contact your administrator to verify.' },
    E501: { situation: 'Page updated', studentMessage: 'Refresh your browser to get the latest version.', staffMessage: 'Application updated. Refresh your browser to use the new version.' },
  },
};

export function formatErrorMessage(
  code: ErrorCode,
  audience: 'student' | 'staff',
  vars?: Record<string, string | number>,
  locale: Locale = 'zh-CN',
): string {
  const base = ERROR_CATALOG[code];
  if (!base) return String(code);
  const localized = locale === 'zh-CN' ? base : (ERROR_CATALOG_I18N[locale]?.[code] ?? base);
  const raw =
    audience === 'student'
      ? (localized.studentMessage ?? localized.staffMessage ?? localized.situation)
      : (localized.staffMessage ?? localized.studentMessage ?? localized.situation);
  if (!vars) return raw;
  return Object.entries(vars).reduce(
    (acc, [key, val]) => acc.replaceAll(`{${key}}`, String(val)),
    raw,
  );
}
