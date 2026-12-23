import type { Locale } from './i18n.js';
import type { BlockCategory, BlockType } from './blocks.js';
import { BLOCK_CATALOG, BLOCK_CATEGORIES } from './blocks.js';
import type { RobotModelId } from './robots.js';
import { ROBOT_SPECS } from './robots.js';

export const BLOCK_CATEGORY_LABELS_I18N: Record<BlockCategory, Record<Locale, string>> = {
  task: { 'zh-CN': '任务', 'zh-TW': '任務', 'pt-PT': 'Tarefa', 'en-US': 'Task' },
  motion: { 'zh-CN': '移动', 'zh-TW': '移動', 'pt-PT': 'Movimento', 'en-US': 'Motion' },
  manipulation: { 'zh-CN': '操作', 'zh-TW': '操作', 'pt-PT': 'Manipulação', 'en-US': 'Arm' },
  transport: { 'zh-CN': '搬运', 'zh-TW': '搬運', 'pt-PT': 'Transporte', 'en-US': 'Cargo' },
  perception: { 'zh-CN': '感知', 'zh-TW': '感知', 'pt-PT': 'Perceção', 'en-US': 'Sensing' },
  control: { 'zh-CN': '控制', 'zh-TW': '控制', 'pt-PT': 'Controlo', 'en-US': 'Control' },
  robot_action: { 'zh-CN': '动作', 'zh-TW': '動作', 'pt-PT': 'Ações', 'en-US': 'Actions' },
};

export const BLOCK_LABELS_I18N: Record<BlockType, Record<Locale, { label: string; ttsText: string }>> = {
  start_task: {
    'zh-CN': { label: '开始任务', ttsText: '开始任务，放在程序最前面' },
    'zh-TW': { label: '開始任務', ttsText: '開始任務，放在程式最前面' },
    'pt-PT': { label: 'Iniciar tarefa', ttsText: 'Iniciar tarefa, colocar no início do programa' },
    'en-US': { label: 'Start task', ttsText: 'Start task, place at the top of the program' },
  },
  end_task: {
    'zh-CN': { label: '结束任务', ttsText: '结束任务，停在当前位置' },
    'zh-TW': { label: '結束任務', ttsText: '結束任務，停在目前位置' },
    'pt-PT': { label: 'Terminar tarefa', ttsText: 'Terminar tarefa e parar na posição atual' },
    'en-US': { label: 'End task', ttsText: 'End task and stop at the current position' },
  },
  back_to_start: {
    'zh-CN': { label: '回到起点', ttsText: '回到起点位置' },
    'zh-TW': { label: '回到起點', ttsText: '回到起點位置' },
    'pt-PT': { label: 'Voltar ao início', ttsText: 'Voltar ao ponto de partida' },
    'en-US': { label: 'Return to start', ttsText: 'Return to the starting point' },
  },
  goto: {
    'zh-CN': { label: '走到点位', ttsText: '朝选好的点位直线走过去' },
    'zh-TW': { label: '走到點位', ttsText: '朝選好的點位直線走過去' },
    'pt-PT': { label: 'Ir para ponto', ttsText: 'Mover em linha reta até ao ponto escolhido' },
    'en-US': { label: 'Go to point', ttsText: 'Move straight to the selected point' },
  },
  move_forward: {
    'zh-CN': { label: '前进', ttsText: '向前直走一段距离' },
    'zh-TW': { label: '前進', ttsText: '向前直走一段距離' },
    'pt-PT': { label: 'Avançar', ttsText: 'Avançar em frente uma distância' },
    'en-US': { label: 'Move forward', ttsText: 'Move forward by a set distance' },
  },
  move_backward: {
    'zh-CN': { label: '后退', ttsText: '向后退一段距离' },
    'zh-TW': { label: '後退', ttsText: '向後退一段距離' },
    'pt-PT': { label: 'Recuar', ttsText: 'Recuar uma distância' },
    'en-US': { label: 'Move backward', ttsText: 'Move backward by a set distance' },
  },
  turn_left: {
    'zh-CN': { label: '左转', ttsText: '向左转一个角度' },
    'zh-TW': { label: '左轉', ttsText: '向左轉一個角度' },
    'pt-PT': { label: 'Virar à esquerda', ttsText: 'Rodar para a esquerda pelo ângulo definido' },
    'en-US': { label: 'Turn left', ttsText: 'Turn left by a set angle' },
  },
  turn_right: {
    'zh-CN': { label: '右转', ttsText: '向右转一个角度' },
    'zh-TW': { label: '右轉', ttsText: '向右轉一個角度' },
    'pt-PT': { label: 'Virar à direita', ttsText: 'Rodar para a direita pelo ângulo definido' },
    'en-US': { label: 'Turn right', ttsText: 'Turn right by a set angle' },
  },
  stop: {
    'zh-CN': { label: '停下', ttsText: '立刻停下来' },
    'zh-TW': { label: '停下', ttsText: '立刻停下來' },
    'pt-PT': { label: 'Parar', ttsText: 'Parar imediatamente' },
    'en-US': { label: 'Stop', ttsText: 'Stop immediately' },
  },
  move_above_object: {
    'zh-CN': { label: '移到物体上方', ttsText: '把夹爪移到选好物体的上方' },
    'zh-TW': { label: '移到物體上方', ttsText: '把夾爪移到選好物體的上方' },
    'pt-PT': { label: 'Mover sobre objeto', ttsText: 'Mover a garra para cima do objeto selecionado' },
    'en-US': { label: 'Move above object', ttsText: 'Move the gripper above the chosen object' },
  },
  move_to_target: {
    'zh-CN': { label: '移到目标区', ttsText: '把夹爪移到目标区上方' },
    'zh-TW': { label: '移到目標區', ttsText: '把夾爪移到目標區上方' },
    'pt-PT': { label: 'Mover para zona alvo', ttsText: 'Mover a garra para cima da zona alvo' },
    'en-US': { label: 'Move to target zone', ttsText: 'Move the gripper above the target zone' },
  },
  pick: {
    'zh-CN': { label: '抓取', ttsText: '下降夹爪并抓起物体' },
    'zh-TW': { label: '抓取', ttsText: '下降夾爪並抓起物體' },
    'pt-PT': { label: 'Agarrar', ttsText: 'Baixar a garra e agarrar o objeto' },
    'en-US': { label: 'Pick up', ttsText: 'Lower the gripper and pick up the object' },
  },
  place: {
    'zh-CN': { label: '放下', ttsText: '下降夹爪并轻轻放下物体' },
    'zh-TW': { label: '放下', ttsText: '下降夾爪並輕輕放下物體' },
    'pt-PT': { label: 'Pousar', ttsText: 'Baixar a garra e pousar o objeto suavemente' },
    'en-US': { label: 'Place down', ttsText: 'Lower the gripper and gently place the object' },
  },
  reset_pose: {
    'zh-CN': { label: '回到初始姿态', ttsText: '机械臂回到开始时的姿势' },
    'zh-TW': { label: '回到初始姿態', ttsText: '機械臂回到開始時的姿勢' },
    'pt-PT': { label: 'Repor postura inicial', ttsText: 'Regressar o braço robótico à postura inicial' },
    'en-US': { label: 'Reset arm pose', ttsText: 'Return the robotic arm to its home pose' },
  },
  load_cargo: {
    'zh-CN': { label: '装货', ttsText: '在装货点把货物装到背上' },
    'zh-TW': { label: '裝貨', ttsText: '在裝貨點把貨物裝到背上' },
    'pt-PT': { label: 'Carregar carga', ttsText: 'Carregar a encomenda no ponto de carga' },
    'en-US': { label: 'Load cargo', ttsText: 'Load cargo onto the robot at the loading point' },
  },
  unload_cargo: {
    'zh-CN': { label: '卸货', ttsText: '在卸货点把货物卸下来' },
    'zh-TW': { label: '卸貨', ttsText: '在卸貨點把貨物卸下來' },
    'pt-PT': { label: 'Descarregar carga', ttsText: 'Descarregar a encomenda no ponto de descarga' },
    'en-US': { label: 'Unload cargo', ttsText: 'Unload cargo at the drop-off point' },
  },
  photo: {
    'zh-CN': { label: '拍照', ttsText: '用机器人相机拍一张照片' },
    'zh-TW': { label: '拍照', ttsText: '用機器人相機拍一張照片' },
    'pt-PT': { label: 'Tirar foto', ttsText: 'Capturar uma foto com a câmara do robô' },
    'en-US': { label: 'Take photo', ttsText: 'Take a photo with the robot camera' },
  },
  guard_obstacle_stop: {
    'zh-CN': { label: '移动时遇到障碍就停下', ttsText: '后面走路时遇到障碍保持安全距离停下' },
    'zh-TW': { label: '移動時遇到障礙就停下', ttsText: '之後行走時遇到障礙保持安全距離停下' },
    'pt-PT': { label: 'Parar se houver obstáculo', ttsText: 'Parar à distância de segurança ao detetar obstáculos' },
    'en-US': { label: 'Stop on obstacle while moving', ttsText: 'Keep a safe distance and stop if an obstacle appears' },
  },
  recognize_color: {
    'zh-CN': { label: '识别颜色', ttsText: '识别眼前物体的颜色' },
    'zh-TW': { label: '識別顏色', ttsText: '識別眼前物體的顏色' },
    'pt-PT': { label: 'Reconhecer cor', ttsText: 'Identificar a cor do objeto à frente' },
    'en-US': { label: 'Recognize color', ttsText: 'Identify the color of the object ahead' },
  },
  recognize_sign: {
    'zh-CN': { label: '识别标志', ttsText: '识别前面的标志牌' },
    'zh-TW': { label: '識別標誌', ttsText: '識別前面的標誌牌' },
    'pt-PT': { label: 'Reconhecer sinal', ttsText: 'Identificar a placa de sinalização à frente' },
    'en-US': { label: 'Recognize sign', ttsText: 'Identify the safety sign ahead' },
  },
  read_meter: {
    'zh-CN': { label: '读取仪表', ttsText: '读取仪表的数字' },
    'zh-TW': { label: '讀取儀表', ttsText: '讀取儀表的數字' },
    'pt-PT': { label: 'Ler medidor', ttsText: 'Ler o valor no medidor' },
    'en-US': { label: 'Read meter', ttsText: 'Read the gauge or meter value' },
  },
  detect_object: {
    'zh-CN': { label: '检测到物体', ttsText: '看看前面有没有目标物体' },
    'zh-TW': { label: '偵測到物體', ttsText: '看看前面有沒有目標物體' },
    'pt-PT': { label: 'Detetar objeto', ttsText: 'Verificar se existe um objeto alvo à frente' },
    'en-US': { label: 'Detect object', ttsText: 'Check whether the target object is ahead' },
  },
  see_obstacle: {
    'zh-CN': { label: '看到障碍', ttsText: '判断前方安全距离内有没有障碍' },
    'zh-TW': { label: '看到障礙', ttsText: '判斷前方安全距離內有沒有障礙' },
    'pt-PT': { label: 'Obstáculo à frente', ttsText: 'Verificar se há obstáculo dentro da distância de segurança' },
    'en-US': { label: 'Obstacle ahead', ttsText: 'Check if an obstacle is within safety distance' },
  },
  repeat: {
    'zh-CN': { label: '重复', ttsText: '把里面的积木重复做几次' },
    'zh-TW': { label: '重複', ttsText: '把裡面的積木重複做幾次' },
    'pt-PT': { label: 'Repetir', ttsText: 'Repetir os blocos interiores várias vezes' },
    'en-US': { label: 'Repeat', ttsText: 'Repeat the enclosed blocks several times' },
  },
  wait: {
    'zh-CN': { label: '等待', ttsText: '原地等一小会儿' },
    'zh-TW': { label: '等待', ttsText: '原地等一小會兒' },
    'pt-PT': { label: 'Esperar', ttsText: 'Aguardar parado durante alguns segundos' },
    'en-US': { label: 'Wait', ttsText: 'Pause in place for a moment' },
  },
  if_do: {
    'zh-CN': { label: '如果……就……', ttsText: '如果条件成立，就执行里面的积木' },
    'zh-TW': { label: '如果……就……', ttsText: '如果條件成立，就執行裡面的積木' },
    'pt-PT': { label: 'Se … então …', ttsText: 'Se a condição for verdadeira, executa os blocos' },
    'en-US': { label: 'If … do …', ttsText: 'If the condition is true, run the blocks inside' },
  },
  if_else: {
    'zh-CN': { label: '如果……否则……', ttsText: '如果条件成立做第一组，不成立做第二组' },
    'zh-TW': { label: '如果……否則……', ttsText: '如果條件成立做第一組，不成立做第二組' },
    'pt-PT': { label: 'Se … senão …', ttsText: 'Se for verdadeira faz o primeiro grupo, senão o segundo' },
    'en-US': { label: 'If … else …', ttsText: 'Run the first group if true, otherwise the second' },
  },
  set_var: {
    'zh-CN': { label: '设置计数', ttsText: '把计数设为指定数字' },
    'zh-TW': { label: '設定計數', ttsText: '把計數設為指定數字' },
    'pt-PT': { label: 'Definir contador', ttsText: 'Definir o contador para o valor indicado' },
    'en-US': { label: 'Set counter', ttsText: 'Set the counter to a specific number' },
  },
  change_var: {
    'zh-CN': { label: '计数增加', ttsText: '把计数加上一个数字' },
    'zh-TW': { label: '計數增加', ttsText: '把計數加上一個數字' },
    'pt-PT': { label: 'Alterar contador', ttsText: 'Somar um número ao contador' },
    'en-US': { label: 'Change counter', ttsText: 'Add a number to the counter' },
  },
  duck_nod: {
    'zh-CN': { label: '点头示意', ttsText: '小鸭机器人点点头' },
    'zh-TW': { label: '點頭示意', ttsText: '小鴨機器人點點頭' },
    'pt-PT': { label: 'Acenar com a cabeça', ttsText: 'O robô pato acena com a cabeça' },
    'en-US': { label: 'Nod head', ttsText: 'MicroDuck nods politely' },
  },
  duck_flap: {
    'zh-CN': { label: '拍拍翅膀', ttsText: '小鸭机器人开心地拍拍翅膀' },
    'zh-TW': { label: '拍拍翅膀', ttsText: '小鴨機器人開心地拍拍翅膀' },
    'pt-PT': { label: 'Bater as asas', ttsText: 'O robô pato bate as asas alegremente' },
    'en-US': { label: 'Flap wings', ttsText: 'MicroDuck happily flaps its wings' },
  },
  duck_greet: {
    'zh-CN': { label: '打招呼', ttsText: '小鸭机器人向大家打招呼' },
    'zh-TW': { label: '打招呼', ttsText: '小鴨機器人向大家打招呼' },
    'pt-PT': { label: 'Cumprimentar', ttsText: 'O robô pato cumprimenta todos' },
    'en-US': { label: 'Greet everyone', ttsText: 'MicroDuck greets everyone' },
  },
  fhl_spin: {
    'zh-CN': { label: '原地旋转一圈', ttsText: '风火轮原地转一圈展示' },
    'zh-TW': { label: '原地旋轉一圈', ttsText: '風火輪原地轉一圈展示' },
    'pt-PT': { label: 'Rodar 360° no local', ttsText: 'O robô gira uma volta completa no local' },
    'en-US': { label: 'Spin 360° in place', ttsText: 'FengHuoLun spins around in place' },
  },
  fhl_flash: {
    'zh-CN': { label: '警示灯闪烁', ttsText: '风火轮闪烁安全提示灯' },
    'zh-TW': { label: '警示燈閃爍', ttsText: '風火輪閃爍安全提示燈' },
    'pt-PT': { label: 'Piscar luz de aviso', ttsText: 'Piscar a luz de aviso de segurança' },
    'en-US': { label: 'Flash warning light', ttsText: 'Flash the safety warning light' },
  },
  fhl_boost: {
    'zh-CN': { label: '开启巡航模式', ttsText: '风火轮切换为平稳巡航模式' },
    'zh-TW': { label: '開啟巡航模式', ttsText: '風火輪切換為平穩巡航模式' },
    'pt-PT': { label: 'Ativar modo cruzeiro', ttsText: 'Ativar o modo de cruzeiro estável' },
    'en-US': { label: 'Enable cruise mode', ttsText: 'Switch to smooth cruise mode' },
  },
};

export const BLOCK_PARAM_LABELS_I18N: Record<string, Record<Locale, string>> = {
  anchor: { 'zh-CN': '点位', 'zh-TW': '點位', 'pt-PT': 'Ponto', 'en-US': 'Point' },
  speed: { 'zh-CN': '速度', 'zh-TW': '速度', 'pt-PT': 'Velocidade', 'en-US': 'Speed' },
  distance: { 'zh-CN': '距离', 'zh-TW': '距離', 'pt-PT': 'Distância', 'en-US': 'Distance' },
  angle: { 'zh-CN': '角度', 'zh-TW': '角度', 'pt-PT': 'Ângulo', 'en-US': 'Angle' },
  arm_speed: { 'zh-CN': '速度', 'zh-TW': '速度', 'pt-PT': 'Velocidade', 'en-US': 'Speed' },
  grasp_height_cm: { 'zh-CN': '抓取高度', 'zh-TW': '抓取高度', 'pt-PT': 'Altura', 'en-US': 'Height' },
  safety_distance: { 'zh-CN': '安全距离', 'zh-TW': '安全距離', 'pt-PT': 'Dist. segura', 'en-US': 'Safe dist' },
  target: { 'zh-CN': '对象', 'zh-TW': '對象', 'pt-PT': 'Alvo', 'en-US': 'Target' },
  times: { 'zh-CN': '次数', 'zh-TW': '次數', 'pt-PT': 'Vezes', 'en-US': 'Times' },
  seconds: { 'zh-CN': '时间', 'zh-TW': '時間', 'pt-PT': 'Tempo', 'en-US': 'Time' },
  condition: { 'zh-CN': '条件', 'zh-TW': '條件', 'pt-PT': 'Condição', 'en-US': 'Condition' },
  var_name: { 'zh-CN': '变量', 'zh-TW': '變數', 'pt-PT': 'Variável', 'en-US': 'Variable' },
  value: { 'zh-CN': '数值', 'zh-TW': '數值', 'pt-PT': 'Valor', 'en-US': 'Value' },
  delta: { 'zh-CN': '增加', 'zh-TW': '增加', 'pt-PT': 'Somar', 'en-US': 'By' },
};

const BLOCK_PARAM_TEXT_I18N: Record<string, Record<Locale, string>> = {
  点位: { 'zh-CN': '点位', 'zh-TW': '點位', 'pt-PT': 'Ponto', 'en-US': 'Point' },
  物体: { 'zh-CN': '物体', 'zh-TW': '物體', 'pt-PT': 'Objeto', 'en-US': 'Object' },
  目标区: { 'zh-CN': '目标区', 'zh-TW': '目標區', 'pt-PT': 'Zona alvo', 'en-US': 'Target zone' },
  抓取高度: { 'zh-CN': '抓取高度', 'zh-TW': '抓取高度', 'pt-PT': 'Alt. agarrar', 'en-US': 'Pick height' },
  放下高度: { 'zh-CN': '放下高度', 'zh-TW': '放下高度', 'pt-PT': 'Alt. pousar', 'en-US': 'Place height' },
  安全距离: { 'zh-CN': '安全距离', 'zh-TW': '安全距離', 'pt-PT': 'Dist. segura', 'en-US': 'Safe dist' },
  对象: { 'zh-CN': '对象', 'zh-TW': '對象', 'pt-PT': 'Alvo', 'en-US': 'Target' },
  标志: { 'zh-CN': '标志', 'zh-TW': '標誌', 'pt-PT': 'Sinal', 'en-US': 'Sign' },
  仪表: { 'zh-CN': '仪表', 'zh-TW': '儀表', 'pt-PT': 'Medidor', 'en-US': 'Meter' },
  速度: { 'zh-CN': '速度', 'zh-TW': '速度', 'pt-PT': 'Velocidade', 'en-US': 'Speed' },
  距离: { 'zh-CN': '距离', 'zh-TW': '距離', 'pt-PT': 'Distância', 'en-US': 'Distance' },
  角度: { 'zh-CN': '角度', 'zh-TW': '角度', 'pt-PT': 'Ângulo', 'en-US': 'Angle' },
  次数: { 'zh-CN': '次数', 'zh-TW': '次數', 'pt-PT': 'Vezes', 'en-US': 'Times' },
  时间: { 'zh-CN': '时间', 'zh-TW': '時間', 'pt-PT': 'Tempo', 'en-US': 'Time' },
  条件: { 'zh-CN': '条件', 'zh-TW': '條件', 'pt-PT': 'Condição', 'en-US': 'Condition' },
  变量: { 'zh-CN': '变量', 'zh-TW': '變數', 'pt-PT': 'Variável', 'en-US': 'Variable' },
  数值: { 'zh-CN': '数值', 'zh-TW': '數值', 'pt-PT': 'Valor', 'en-US': 'Value' },
  增加: { 'zh-CN': '增加', 'zh-TW': '增加', 'pt-PT': 'Somar', 'en-US': 'By' },
  机器人速度: { 'zh-CN': '机器人速度', 'zh-TW': '機器人速度', 'pt-PT': 'Velocidade do robô', 'en-US': 'Robot speed' },
  机械臂速度: { 'zh-CN': '机械臂速度', 'zh-TW': '機械臂速度', 'pt-PT': 'Velocidade do braço', 'en-US': 'Arm speed' },
  巡航速度: { 'zh-CN': '巡航速度', 'zh-TW': '巡航速度', 'pt-PT': 'Velocidade cruzeiro', 'en-US': 'Cruise speed' },
};

export const BLOCK_OPTION_LABELS_I18N: Record<string, Record<Locale, string>> = {
  slow: { 'zh-CN': '慢', 'zh-TW': '慢', 'pt-PT': 'Lento', 'en-US': 'Slow' },
  medium: { 'zh-CN': '中', 'zh-TW': '中', 'pt-PT': 'Médio', 'en-US': 'Medium' },
  fast: { 'zh-CN': '快', 'zh-TW': '快', 'pt-PT': 'Rápido', 'en-US': 'Fast' },
  obstacle_within: { 'zh-CN': '看到障碍', 'zh-TW': '看到障礙', 'pt-PT': 'Obstáculo à frente', 'en-US': 'Obstacle ahead' },
  color_is_red: { 'zh-CN': '颜色是红色', 'zh-TW': '顏色是紅色', 'pt-PT': 'Cor é vermelha', 'en-US': 'Color is red' },
  color_is_blue: { 'zh-CN': '颜色是蓝色', 'zh-TW': '顏色是藍色', 'pt-PT': 'Cor é azul', 'en-US': 'Color is blue' },
  color_is_green: { 'zh-CN': '颜色是绿色', 'zh-TW': '顏色是綠色', 'pt-PT': 'Cor é verde', 'en-US': 'Color is green' },
  sign_detected: { 'zh-CN': '识别到标志', 'zh-TW': '識別到標誌', 'pt-PT': 'Sinal detetado', 'en-US': 'Sign detected' },
  object_detected: { 'zh-CN': '检测到物体', 'zh-TW': '偵測到物體', 'pt-PT': 'Objeto detetado', 'en-US': 'Object detected' },
  meter_normal: { 'zh-CN': '仪表正常', 'zh-TW': '儀表正常', 'pt-PT': 'Medidor normal', 'en-US': 'Meter normal' },
  var_gt_1: { 'zh-CN': '计数大于 1', 'zh-TW': '計數大於 1', 'pt-PT': 'Contador > 1', 'en-US': 'Counter > 1' },
  count: { 'zh-CN': '计数', 'zh-TW': '計數', 'pt-PT': 'Contador', 'en-US': 'Count' },
  retry: { 'zh-CN': '重试次数', 'zh-TW': '重試次數', 'pt-PT': 'Tentativas', 'en-US': 'Retries' },
  auto: { 'zh-CN': '前方最近目标', 'zh-TW': '前方最近目標', 'pt-PT': 'Alvo mais próximo', 'en-US': 'Nearest ahead' },
};

export const BLOCK_UNIT_LABELS_I18N: Record<string, Record<Locale, string>> = {
  次: { 'zh-CN': '次', 'zh-TW': '次', 'pt-PT': 'x', 'en-US': 'x' },
  秒: { 'zh-CN': '秒', 'zh-TW': '秒', 'pt-PT': 's', 'en-US': 's' },
};

export const ROBOT_LABELS_I18N: Record<RobotModelId, Record<Locale, { name: string; shortName: string; description: string }>> = {
  'QUAD-GO2': {
    'zh-CN': {
      name: ROBOT_SPECS['QUAD-GO2'].name,
      shortName: ROBOT_SPECS['QUAD-GO2'].shortName,
      description: ROBOT_SPECS['QUAD-GO2'].description,
    },
    'zh-TW': {
      name: '四足機器人',
      shortName: '機器狗',
      description: '適用於小區巡檢、校園巡檢、家庭尋物與倉儲搬運，採用運動學驅動與四足步態動畫。',
    },
    'pt-PT': {
      name: 'Robô Quadrúpede',
      shortName: 'Cão Robô',
      description: 'Indicado para patrulha comunitária, campus, busca doméstica e logística com locomoção quadrúpede.',
    },
    'en-US': {
      name: 'Quadruped Robot',
      shortName: 'Robot Dog',
      description: 'Built for community patrol, campus inspection, home search, and cargo transport with quadruped gait.',
    },
  },
  'ARM-SO101': {
    'zh-CN': {
      name: ROBOT_SPECS['ARM-SO101'].name,
      shortName: ROBOT_SPECS['ARM-SO101'].shortName,
      description: ROBOT_SPECS['ARM-SO101'].description,
    },
    'zh-TW': {
      name: '桌面機械臂',
      shortName: '機械臂',
      description: '適用於倉儲分揀與桌面整理，解析逆運動學移動末端，吸附式夾爪容差 1 厘米 / 10 度。',
    },
    'pt-PT': {
      name: 'Braço Robótico de Mesa',
      shortName: 'Braço Robótico',
      description: 'Indicado para triagem de armazém e arrumação de secretária com cinemática inversa (tolerância 1 cm / 10°).',
    },
    'en-US': {
      name: 'Desktop Robotic Arm',
      shortName: 'Robotic Arm',
      description: 'Built for warehouse sorting and desk organization using inverse kinematics (1 cm / 10° grasp tolerance).',
    },
  },
  'BIPED-MICRODUCK': {
    'zh-CN': {
      name: ROBOT_SPECS['BIPED-MICRODUCK'].name,
      shortName: ROBOT_SPECS['BIPED-MICRODUCK'].shortName,
      description: ROBOT_SPECS['BIPED-MICRODUCK'].description,
    },
    'zh-TW': {
      name: 'YQ MicroDuck 雙足機器人',
      shortName: '小鴨機器人',
      description: '靈巧雙足互動機器人，支援點頭、拍翼與打招呼等機型專屬動作，適合客廳與校園互動任務。',
    },
    'pt-PT': {
      name: 'Robô Bípede YQ MicroDuck',
      shortName: 'MicroDuck',
      description: 'Robô bípede interativo com ações de acenar, bater asas e cumprimentar para tarefas escolares e domésticas.',
    },
    'en-US': {
      name: 'YQ MicroDuck Biped Robot',
      shortName: 'MicroDuck',
      description: 'Agile interactive biped robot with nod, wing-flap, and greeting actions for home and campus tasks.',
    },
  },
  'WHEEL-FHL': {
    'zh-CN': {
      name: ROBOT_SPECS['WHEEL-FHL'].name,
      shortName: ROBOT_SPECS['WHEEL-FHL'].shortName,
      description: ROBOT_SPECS['WHEEL-FHL'].description,
    },
    'zh-TW': {
      name: 'YQ 風火輪機器人',
      shortName: '風火輪',
      description: '高機動雙輪運送與巡檢機器人，支援原地旋轉、燈光閃爍與快速巡航，適合倉儲與巡檢場景。',
    },
    'pt-PT': {
      name: 'Robô de Duas Rodas YQ FengHuoLun',
      shortName: 'FengHuoLun',
      description: 'Robô ágil de duas rodas para transporte e patrulha, com rotação 360°, luz de aviso e modo cruzeiro.',
    },
    'en-US': {
      name: 'YQ FengHuoLun Wheeled Robot',
      shortName: 'FengHuoLun',
      description: 'High-agility two-wheel transport and patrol robot with 360° spin, warning flash, and cruise mode.',
    },
  },
};

export function getBlockCategoryLabel(category: BlockCategory, locale: Locale = 'zh-CN'): string {
  return BLOCK_CATEGORY_LABELS_I18N[category]?.[locale] ?? BLOCK_CATEGORIES[category]?.label ?? category;
}

export function getBlockLabel(blockType: string, locale: Locale = 'zh-CN'): string {
  const entry = BLOCK_LABELS_I18N[blockType as BlockType]?.[locale];
  if (entry) return entry.label;
  return BLOCK_CATALOG[blockType as BlockType]?.label ?? blockType;
}

export function getBlockTtsText(blockType: string, locale: Locale = 'zh-CN'): string {
  const entry = BLOCK_LABELS_I18N[blockType as BlockType]?.[locale];
  if (entry) return entry.ttsText;
  return BLOCK_CATALOG[blockType as BlockType]?.ttsText ?? blockType;
}

export function getBlockParamLabel(paramName: string, fallbackLabel: string | undefined, locale: Locale = 'zh-CN'): string {
  if (fallbackLabel && BLOCK_PARAM_TEXT_I18N[fallbackLabel]?.[locale]) {
    return BLOCK_PARAM_TEXT_I18N[fallbackLabel][locale];
  }
  if (BLOCK_PARAM_LABELS_I18N[paramName]?.[locale]) {
    return BLOCK_PARAM_LABELS_I18N[paramName][locale];
  }
  return fallbackLabel || paramName;
}

export function getBlockOptionLabel(value: string, fallbackLabel: string | undefined, locale: Locale = 'zh-CN'): string {
  return BLOCK_OPTION_LABELS_I18N[value]?.[locale] ?? fallbackLabel ?? value;
}

export function getBlockUnitLabel(unit: string | undefined, locale: Locale = 'zh-CN'): string {
  if (!unit) return '';
  return BLOCK_UNIT_LABELS_I18N[unit]?.[locale] ?? unit;
}

export function getRobotLocalized(modelId: string, locale: Locale = 'zh-CN') {
  const spec = ROBOT_SPECS[modelId as RobotModelId] ?? ROBOT_SPECS['QUAD-GO2'];
  return ROBOT_LABELS_I18N[spec.modelId]?.[locale] ?? {
    name: spec.name,
    shortName: spec.shortName,
    description: spec.description,
  };
}
