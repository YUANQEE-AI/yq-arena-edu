import type { Locale } from '@yq-edu/shared';
import { toTraditionalChinese } from './zh-tw-converter';

type QuadText = { 'zh-CN': string; 'zh-TW'?: string; 'pt-PT': string; 'en-US': string };

function resolveQuad(entry: QuadText | undefined, fallback: string, locale: Locale): string {
  if (!entry) {
    return locale === 'zh-TW' ? toTraditionalChinese(fallback) : fallback;
  }
  if (locale === 'zh-CN') return entry['zh-CN'];
  if (locale === 'zh-TW') return entry['zh-TW'] ?? toTraditionalChinese(entry['zh-CN']);
  return entry[locale] || entry['en-US'];
}

export const SCENE_NAMES_I18N: Record<string, QuadText> = {
  'SCN-XIAOQU-01': { 'zh-CN': '小区巡检', 'pt-PT': 'Patrulha Comunitária', 'en-US': 'Community Patrol' },
  'SCN-CAMPUS-01': { 'zh-CN': '校园巡检', 'pt-PT': 'Patrulha no Campus', 'en-US': 'Campus Patrol' },
  'SCN-WAREHOUSE-01': { 'zh-CN': '仓储分拣', 'pt-PT': 'Armazém e Transporte', 'en-US': 'Warehouse Logistics' },
  'SCN-WAREHOUSE-ARM-01': { 'zh-CN': '机械臂分拣', 'pt-PT': 'Triagem com Braço Robótico', 'en-US': 'Robotic Arm Sorting' },
  'SCN-LIVING-01': { 'zh-CN': '家庭客厅', 'pt-PT': 'Sala de Estar', 'en-US': 'Living Room' },
  'SCN-LIVING-ARM-01': { 'zh-CN': '桌面整理', 'pt-PT': 'Arrumação de Secretária', 'en-US': 'Desk Organization' },
  'SCN-PARK-01': { 'zh-CN': '公园巡检', 'pt-PT': 'Patrulha no Parque', 'en-US': 'Eco Park Patrol' },
  'SCN-CAMPUS-CUSTOM-01': { 'zh-CN': '本校专属校园中庭', 'pt-PT': 'Campus Personalizado', 'en-US': 'Custom Campus Courtyard' },
};

export const DOMAIN_NAMES_I18N: Record<string, QuadText> = {
  物业服务: { 'zh-CN': '物业服务', 'pt-PT': 'Gestão Comunitária', 'en-US': 'Property Service' },
  智慧校园: { 'zh-CN': '智慧校园', 'pt-PT': 'Campus Inteligente', 'en-US': 'Smart Campus' },
  智能物流: { 'zh-CN': '智能物流', 'pt-PT': 'Logística Inteligente', 'en-US': 'Smart Logistics' },
  家庭服务: { 'zh-CN': '家庭服务', 'pt-PT': 'Assistência Doméstica', 'en-US': 'Home Service' },
  生态环保: { 'zh-CN': '生态环保', 'pt-PT': 'Ecologia e Ambiente', 'en-US': 'Eco Conservation' },
  互动陪伴: { 'zh-CN': '互动陪伴', 'pt-PT': 'Interação e Companhia', 'en-US': 'Interactive Companion' },
};

export const PACK_NAMES_I18N: Record<string, QuadText> = {
  'PACK-BASE-1.0': { 'zh-CN': '基础课程库', 'pt-PT': 'Biblioteca Curricular Base', 'en-US': 'Core Curriculum Library' },
  'PACK-SCN-PARK-1.0': { 'zh-CN': '公园巡检场景课程包', 'pt-PT': 'Pacote Cenário Parque Ecológico', 'en-US': 'Eco Park Patrol Pack' },
  'PACK-BOT-MICRODUCK-1.0': { 'zh-CN': 'YQ MicroDuck 机型课程包', 'pt-PT': 'Pacote Robô YQ MicroDuck', 'en-US': 'YQ MicroDuck Robot Pack' },
  'PACK-BOT-FENGHUOLUN-1.0': { 'zh-CN': 'YQ 风火轮机器人机型课程包', 'pt-PT': 'Pacote Robô YQ FengHuoLun', 'en-US': 'YQ FengHuoLun Robot Pack' },
  'PACK-CAMPUS-CUSTOM-1.0': { 'zh-CN': '校园专属场景包（本校定制）', 'pt-PT': 'Pacote Campus Personalizado', 'en-US': 'Custom School Campus Pack' },
  'PACK-COMP-2027': { 'zh-CN': '具身智能科创竞赛包（即将推出）', 'pt-PT': 'Pacote de Competição (Em Breve)', 'en-US': 'Robotics Competition Pack (Coming Soon)' },
};

export const UNIT_TITLES_I18N: Record<string, QuadText> = {
  // Base 24 units
  'BASE-XQ-01': { 'zh-CN': '门岗到车棚', 'pt-PT': 'Portaria ao Abrigo de Bicicletas', 'en-US': 'Gate to Bike Shed' },
  'BASE-XQ-02': { 'zh-CN': '绕开快递箱', 'pt-PT': 'Contornar a Caixa de Encomendas', 'en-US': 'Bypass the Delivery Box' },
  'BASE-XQ-03': { 'zh-CN': '巡检三个点位', 'pt-PT': 'Patrulhar Três Pontos', 'en-US': 'Three-Point Patrol' },
  'BASE-XQ-04': { 'zh-CN': '驿站快递运送', 'pt-PT': 'Entrega de Encomendas', 'en-US': 'Parcel Station Delivery' },
  'BASE-XQ-05': { 'zh-CN': '读取消防栓仪表', 'pt-PT': 'Ler o Manómetro do Hidrante', 'en-US': 'Read Fire Hydrant Gauge' },
  'BASE-XQ-06': { 'zh-CN': '夜间巡检与评分优化', 'pt-PT': 'Patrulha Noturna e Otimização', 'en-US': 'Night Patrol & Score Tuning' },
  'BASE-XY-01': { 'zh-CN': '走廊西口到旗台', 'pt-PT': 'Corredor Oeste à Praça da Bandeira', 'en-US': 'West Hall to Flag Plaza' },
  'BASE-XY-02': { 'zh-CN': '环绕操场巡逻', 'pt-PT': 'Patrulha em Volta do Campo', 'en-US': 'Playground Loop Patrol' },
  'BASE-XY-03': { 'zh-CN': '识别校园安全牌', 'pt-PT': 'Reconhecer Sinais de Segurança', 'en-US': 'Campus Safety Sign Check' },
  'BASE-XY-04': { 'zh-CN': '图书角送书到教室', 'pt-PT': 'Entregar Livros à Sala de Aula', 'en-US': 'Deliver Books to Classroom' },
  'BASE-XY-05': { 'zh-CN': '消防柜压力巡查', 'pt-PT': 'Inspeção de Pressão de Incêndio', 'en-US': 'Fire Cabinet Pressure Check' },
  'BASE-XY-06': { 'zh-CN': '全校园综合巡检优化', 'pt-PT': 'Otimização Total da Patrulha', 'en-US': 'Full Campus Patrol Tuning' },
  'BASE-CC-01': { 'zh-CN': '抓取第一个包裹', 'pt-PT': 'Agarrar a Primeira Encomenda', 'en-US': 'Pick the First Package' },
  'BASE-CC-02': { 'zh-CN': '红蓝包裹双色分拣', 'pt-PT': 'Triagem de Encomendas Vermelhas e Azuis', 'en-US': 'Red & Blue Parcel Sorting' },
  'BASE-CC-03': { 'zh-CN': '装货点到卸货点', 'pt-PT': 'Zona de Carga para Descarga', 'en-US': 'Loading to Unloading Zone' },
  'BASE-CC-04': { 'zh-CN': '循环往返运货两次', 'pt-PT': 'Duas Viagens de Transporte em Ciclo', 'en-US': 'Two-Trip Cargo Loop' },
  'BASE-CC-05': { 'zh-CN': '颜色识别智能分拣', 'pt-PT': 'Triagem Inteligente por Cor', 'en-US': 'Color-Based Smart Sorting' },
  'BASE-CC-06': { 'zh-CN': '仓储盘点与调度优化', 'pt-PT': 'Inventário e Otimização de Armazém', 'en-US': 'Warehouse Inventory Tuning' },
  'BASE-KT-01': { 'zh-CN': '积木放回收纳盒', 'pt-PT': 'Arrumar Blocos na Caixa', 'en-US': 'Put Blocks in Storage Box' },
  'BASE-KT-02': { 'zh-CN': '客厅绕茶几巡视', 'pt-PT': 'Contornar a Mesa de Centro', 'en-US': 'Living Room Table Bypass' },
  'BASE-KT-03': { 'zh-CN': '整理书桌三件套', 'pt-PT': 'Organizar Três Itens na Secretária', 'en-US': 'Organize Three Desk Items' },
  'BASE-KT-04': { 'zh-CN': '寻找客厅红皮球', 'pt-PT': 'Encontrar a Bola Vermelha', 'en-US': 'Find the Red Ball' },
  'BASE-KT-05': { 'zh-CN': '按颜色找蓝色水杯', 'pt-PT': 'Encontrar o Copo Azul por Cor', 'en-US': 'Find the Blue Cup by Color' },
  'BASE-KT-06': { 'zh-CN': '居家收纳与安全巡护', 'pt-PT': 'Arrumação e Patrulha Doméstica', 'en-US': 'Home Organization & Safety' },
  // Park 8 units
  'PARK-01': { 'zh-CN': '初探柳岸观景台', 'pt-PT': 'Miradouro dos Salgueiros', 'en-US': 'Willow Viewpoint Intro' },
  'PARK-02': { 'zh-CN': '公园环湖路线', 'pt-PT': 'Rota em Volta do Lago', 'en-US': 'Lakeside Loop Route' },
  'PARK-03': { 'zh-CN': '爱护花草宣传巡查', 'pt-PT': 'Patrulha de Proteção Verde', 'en-US': 'Eco Sign Patrol' },
  'PARK-04': { 'zh-CN': '读取空气气象仪', 'pt-PT': 'Ler Estação de Qualidade do Ar', 'en-US': 'Read Air Quality Meter' },
  'PARK-05': { 'zh-CN': '绕开修剪枝堆', 'pt-PT': 'Contornar os Ramos Podados', 'en-US': 'Bypass Pruned Branches' },
  'PARK-06': { 'zh-CN': '凉亭驿站送水', 'pt-PT': 'Entregar Água ao Pavilhão', 'en-US': 'Pavilion Water Delivery' },
  'PARK-07': { 'zh-CN': '条件判断生态打卡', 'pt-PT': 'Patrulha Ecológica Condicional', 'en-US': 'Conditional Eco Check-In' },
  'PARK-08': { 'zh-CN': '全园智慧巡护优化', 'pt-PT': 'Otimização da Patrulha do Parque', 'en-US': 'Full Park Smart Patrol' },
  // MicroDuck 8 units
  'DUCK-01': { 'zh-CN': '小鸭客厅见面礼', 'pt-PT': 'Saudação do MicroDuck na Sala', 'en-US': 'MicroDuck Living Room Greeting' },
  'DUCK-02': { 'zh-CN': '开心拍翼巡沙发', 'pt-PT': 'Bater Asas Junto ao Sofá', 'en-US': 'Wing-Flap Sofa Patrol' },
  'DUCK-03': { 'zh-CN': '阳台问好拍照', 'pt-PT': 'Cumprimentar e Fotografar na Varanda', 'en-US': 'Balcony Greeting & Photo' },
  'DUCK-04': { 'zh-CN': '校园走廊迎宾员', 'pt-PT': 'Anfitrião no Corredor Escolar', 'en-US': 'Campus Hallway Greeter' },
  'DUCK-05': { 'zh-CN': '旗台礼仪小使者', 'pt-PT': 'Embaixador na Praça da Bandeira', 'en-US': 'Flag Plaza Ambassador' },
  'DUCK-06': { 'zh-CN': '书柜寻物互动', 'pt-PT': 'Busca Interativa na Estante', 'en-US': 'Bookshelf Interactive Search' },
  'DUCK-07': { 'zh-CN': '校园标志礼貌播报', 'pt-PT': 'Aviso Cortês de Sinal Escolar', 'en-US': 'Polite Campus Sign Alert' },
  'DUCK-08': { 'zh-CN': '双足全线巡游优化', 'pt-PT': 'Otimização da Ronda Bípede', 'en-US': 'Full Biped Parade Tuning' },
  // FengHuoLun 8 units
  'FHL-01': { 'zh-CN': '风火轮安全闪灯出发', 'pt-PT': 'Partida com Luz de Aviso', 'en-US': 'Warning-Flash Departure' },
  'FHL-02': { 'zh-CN': '原地旋转展示', 'pt-PT': 'Demonstração de Rotação 360°', 'en-US': '360° Spin Showcase' },
  'FHL-03': { 'zh-CN': '仓储高速运送', 'pt-PT': 'Transporte Rápido em Armazém', 'en-US': 'High-Speed Warehouse Run' },
  'FHL-04': { 'zh-CN': '小区快速三点巡航', 'pt-PT': 'Cruzeiro Rápido em 3 Pontos', 'en-US': 'Fast 3-Point Cruise' },
  'FHL-05': { 'zh-CN': '校园环道巡航闪灯', 'pt-PT': 'Cruzeiro Escolar com Sinal Luminoso', 'en-US': 'Campus Loop Flash Cruise' },
  'FHL-06': { 'zh-CN': '仓库双趟极速配送', 'pt-PT': 'Entrega Dupla Expresso', 'en-US': 'Double Express Delivery' },
  'FHL-07': { 'zh-CN': '智能避障与闪灯预警', 'pt-PT': 'Desvio Inteligente e Alerta Luminoso', 'en-US': 'Smart Avoidance & Flash Alert' },
  'FHL-08': { 'zh-CN': '高机动巡检评分挑战', 'pt-PT': 'Desafio de Pontuação de Alta Agilidade', 'en-US': 'High-Agility Score Challenge' },
};

export const ANCHOR_LABELS_I18N: Record<string, QuadText> = {
  起点: { 'zh-CN': '起点', 'pt-PT': 'Início', 'en-US': 'Start' },
  门岗: { 'zh-CN': '门岗', 'pt-PT': 'Portaria', 'en-US': 'Gate' },
  '1 号巡检点': { 'zh-CN': '1 号巡检点', 'pt-PT': 'Ponto 1', 'en-US': 'Point 1' },
  '2 号巡检点': { 'zh-CN': '2 号巡检点', 'pt-PT': 'Ponto 2', 'en-US': 'Point 2' },
  '3 号巡检点': { 'zh-CN': '3 号巡检点', 'pt-PT': 'Ponto 3', 'en-US': 'Point 3' },
  车棚: { 'zh-CN': '车棚', 'pt-PT': 'Abrigo', 'en-US': 'Bike Shed' },
  左侧绕行点: { 'zh-CN': '左侧绕行点', 'pt-PT': 'Desvio Esq.', 'en-US': 'Left Bypass' },
  右侧绕行点: { 'zh-CN': '右侧绕行点', 'pt-PT': 'Desvio Dir.', 'en-US': 'Right Bypass' },
  步道中点: { 'zh-CN': '步道中点', 'pt-PT': 'Ponto Médio', 'en-US': 'Path Midpoint' },
  消防栓仪表: { 'zh-CN': '消防栓仪表', 'pt-PT': 'Manómetro Hidrante', 'en-US': 'Hydrant Gauge' },
  慢行提示牌: { 'zh-CN': '慢行提示牌', 'pt-PT': 'Sinal Devagar', 'en-US': 'Slow Sign' },
  快递箱: { 'zh-CN': '快递箱', 'pt-PT': 'Caixa Encomenda', 'en-US': 'Delivery Box' },
  快递驿站: { 'zh-CN': '快递驿站', 'pt-PT': 'Posto Encomendas', 'en-US': 'Parcel Station' },
  单元门口: { 'zh-CN': '单元门口', 'pt-PT': 'Entrada Prédio', 'en-US': 'Building Entry' },
  走廊西口: { 'zh-CN': '走廊西口', 'pt-PT': 'Corredor Oeste', 'en-US': 'West Hallway' },
  旗台广场: { 'zh-CN': '旗台广场', 'pt-PT': 'Praça Bandeira', 'en-US': 'Flag Plaza' },
  操场东角: { 'zh-CN': '操场东角', 'pt-PT': 'Canto Este', 'en-US': 'East Field' },
  器材室门前: { 'zh-CN': '器材室门前', 'pt-PT': 'Sala Equipamento', 'en-US': 'Gear Room' },
  小心台阶牌: { 'zh-CN': '小心台阶牌', 'pt-PT': 'Sinal Degraus', 'en-US': 'Watch Steps Sign' },
  保持安静牌: { 'zh-CN': '保持安静牌', 'pt-PT': 'Sinal Silêncio', 'en-US': 'Keep Quiet Sign' },
  灭火器压力表: { 'zh-CN': '灭火器压力表', 'pt-PT': 'Manómetro Extintor', 'en-US': 'Fire Gauge' },
  雪糕筒: { 'zh-CN': '雪糕筒', 'pt-PT': 'Cone Trânsito', 'en-US': 'Traffic Cone' },
  南侧通道: { 'zh-CN': '南侧通道', 'pt-PT': 'Passagem Sul', 'en-US': 'South Path' },
  图书角: { 'zh-CN': '图书角', 'pt-PT': 'Canto Leitura', 'en-US': 'Book Corner' },
  科创教室: { 'zh-CN': '科创教室', 'pt-PT': 'Sala Maker', 'en-US': 'Maker Lab' },
  装货点: { 'zh-CN': '装货点', 'pt-PT': 'Zona de Carga', 'en-US': 'Loading Point' },
  '2 号装货点': { 'zh-CN': '2 号装货点', 'pt-PT': 'Carga n.º 2', 'en-US': 'Loading Point 2' },
  卸货点: { 'zh-CN': '卸货点', 'pt-PT': 'Zona de Descarga', 'en-US': 'Unload Point' },
  打包区: { 'zh-CN': '打包区', 'pt-PT': 'Embalagem', 'en-US': 'Packing Zone' },
  'A 通道口': { 'zh-CN': 'A 通道口', 'pt-PT': 'Corredor A', 'en-US': 'Aisle A' },
  'B 通道口': { 'zh-CN': 'B 通道口', 'pt-PT': 'Corredor B', 'en-US': 'Aisle B' },
  质检点: { 'zh-CN': '质检点', 'pt-PT': 'Controlo Qualidade', 'en-US': 'QC Point' },
  货架标签: { 'zh-CN': '货架标签', 'pt-PT': 'Etiqueta Prateleira', 'en-US': 'Shelf Label' },
  托盘货箱: { 'zh-CN': '托盘货箱', 'pt-PT': 'Palete', 'en-US': 'Pallet Box' },
  底座: { 'zh-CN': '底座', 'pt-PT': 'Base', 'en-US': 'Arm Base' },
  红色包裹: { 'zh-CN': '红色包裹', 'pt-PT': 'Encomenda Vermelha', 'en-US': 'Red Parcel' },
  蓝色包裹: { 'zh-CN': '蓝色包裹', 'pt-PT': 'Encomenda Azul', 'en-US': 'Blue Parcel' },
  绿色包裹: { 'zh-CN': '绿色包裹', 'pt-PT': 'Encomenda Verde', 'en-US': 'Green Parcel' },
  超距货物: { 'zh-CN': '超距货物', 'pt-PT': 'Fora de Alcance', 'en-US': 'Out-of-Reach Box' },
  红色分拣区: { 'zh-CN': '红色分拣区', 'pt-PT': 'Zona Vermelha', 'en-US': 'Red Zone' },
  蓝色分拣区: { 'zh-CN': '蓝色分拣区', 'pt-PT': 'Zona Azul', 'en-US': 'Blue Zone' },
  绿色分拣区: { 'zh-CN': '绿色分拣区', 'pt-PT': 'Zona Verde', 'en-US': 'Green Zone' },
  充电桩: { 'zh-CN': '充电桩', 'pt-PT': 'Base de Carga', 'en-US': 'Charging Dock' },
  沙发旁: { 'zh-CN': '沙发旁', 'pt-PT': 'Junto ao Sofá', 'en-US': 'By Sofa' },
  阳台窗边: { 'zh-CN': '阳台窗边', 'pt-PT': 'Varanda', 'en-US': 'Balcony Window' },
  书柜前: { 'zh-CN': '书柜前', 'pt-PT': 'Estante', 'en-US': 'By Bookshelf' },
  红色皮球: { 'zh-CN': '红色皮球', 'pt-PT': 'Bola Vermelha', 'en-US': 'Red Ball' },
  蓝色水杯: { 'zh-CN': '蓝色水杯', 'pt-PT': 'Copo Azul', 'en-US': 'Blue Cup' },
  矮茶几: { 'zh-CN': '矮茶几', 'pt-PT': 'Mesa de Centro', 'en-US': 'Coffee Table' },
  玄关篮: { 'zh-CN': '玄关篮', 'pt-PT': 'Cesto Entrada', 'en-US': 'Entry Basket' },
  收纳角: { 'zh-CN': '收纳角', 'pt-PT': 'Canto Arrumação', 'en-US': 'Storage Corner' },
  红色积木: { 'zh-CN': '红色积木', 'pt-PT': 'Bloco Vermelho', 'en-US': 'Red Block' },
  蓝色橡皮: { 'zh-CN': '蓝色橡皮', 'pt-PT': 'Borracha Azul', 'en-US': 'Blue Eraser' },
  绿色魔方: { 'zh-CN': '绿色魔方', 'pt-PT': 'Cubo Verde', 'en-US': 'Green Cube' },
  玩具收纳盒: { 'zh-CN': '玩具收纳盒', 'pt-PT': 'Caixa Brinquedos', 'en-US': 'Toy Box' },
  文具收纳盒: { 'zh-CN': '文具收纳盒', 'pt-PT': 'Caixa Papelaria', 'en-US': 'Stationery Box' },
  益智收纳盒: { 'zh-CN': '益智收纳盒', 'pt-PT': 'Caixa Puzzles', 'en-US': 'Puzzle Box' },
  公园南门: { 'zh-CN': '公园南门', 'pt-PT': 'Portão Sul', 'en-US': 'South Park Gate' },
  柳岸观景台: { 'zh-CN': '柳岸观景台', 'pt-PT': 'Miradouro Salgueiro', 'en-US': 'Willow Deck' },
  八角凉亭: { 'zh-CN': '八角凉亭', 'pt-PT': 'Pavilhão Octogonal', 'en-US': 'Octagon Pavilion' },
  草坪广场: { 'zh-CN': '草坪广场', 'pt-PT': 'Relvado Central', 'en-US': 'Lawn Square' },
  爱护花草牌: { 'zh-CN': '爱护花草牌', 'pt-PT': 'Sinal Proteção Verde', 'en-US': 'Protect Plants Sign' },
  空气气象仪: { 'zh-CN': '空气气象仪', 'pt-PT': 'Sensor de Ar', 'en-US': 'Air Quality Meter' },
  修剪枝堆: { 'zh-CN': '修剪枝堆', 'pt-PT': 'Ramos Podados', 'en-US': 'Branch Pile' },
  林荫小道: { 'zh-CN': '林荫小道', 'pt-PT': 'Alameda', 'en-US': 'Shady Path' },
  补给站: { 'zh-CN': '补给站', 'pt-PT': 'Posto Abastecimento', 'en-US': 'Supply Point' },
  凉亭驿站: { 'zh-CN': '凉亭驿站', 'pt-PT': 'Posto Pavilhão', 'en-US': 'Pavilion Station' },
  科创楼大厅: { 'zh-CN': '科创楼大厅', 'pt-PT': 'Átrio Inovação', 'en-US': 'Maker Hall Lobby' },
  科创楼大门: { 'zh-CN': '科创楼大门', 'pt-PT': 'Entrada Inovação', 'en-US': 'Maker Hall Gate' },
  机器人展墙: { 'zh-CN': '机器人展墙', 'pt-PT': 'Mural Robótica', 'en-US': 'Robotics Wall' },
  连廊中庭: { 'zh-CN': '连廊中庭', 'pt-PT': 'Átrio Central', 'en-US': 'Central Courtyard' },
  气象小站: { 'zh-CN': '气象小站', 'pt-PT': 'Mini Estação', 'en-US': 'Weather Station' },
  阳光操场角: { 'zh-CN': '阳光操场角', 'pt-PT': 'Canto Campo', 'en-US': 'Sunny Field Corner' },
  实验安全牌: { 'zh-CN': '实验安全牌', 'pt-PT': 'Sinal Segurança Lab', 'en-US': 'Lab Safety Sign' },
  阅览室提示: { 'zh-CN': '阅览室提示', 'pt-PT': 'Aviso Leitura', 'en-US': 'Reading Room Sign' },
  连廊压力表: { 'zh-CN': '连廊压力表', 'pt-PT': 'Manómetro Galeria', 'en-US': 'Gallery Gauge' },
  中庭消防表: { 'zh-CN': '中庭消防表', 'pt-PT': 'Manómetro Átrio', 'en-US': 'Atrium Fire Gauge' },
  展板支架: { 'zh-CN': '展板支架', 'pt-PT': 'Painel Expositor', 'en-US': 'Display Stand' },
  南侧连廊: { 'zh-CN': '南侧连廊', 'pt-PT': 'Galeria Sul', 'en-US': 'South Corridor' },
  器材柜: { 'zh-CN': '器材柜', 'pt-PT': 'Armário Material', 'en-US': 'Equipment Locker' },
  讲台区: { 'zh-CN': '讲台区', 'pt-PT': 'Zona do Pódio', 'en-US': 'Podium Area' },
  临时推车: { 'zh-CN': '临时推车', 'pt-PT': 'Carrinho Temporário', 'en-US': 'Temp Cart' },
  // Scoring metrics
  完成: { 'zh-CN': '完成', 'pt-PT': 'Conclusão', 'en-US': 'Completion' },
  任务完成: { 'zh-CN': '任务完成', 'pt-PT': 'Conclusão', 'en-US': 'Task Completed' },
  用时: { 'zh-CN': '用时', 'pt-PT': 'Tempo', 'en-US': 'Time' },
  耗时效率: { 'zh-CN': '耗时效率', 'pt-PT': 'Eficiência de Tempo', 'en-US': 'Time Efficiency' },
  无碰撞: { 'zh-CN': '无碰撞', 'pt-PT': 'Sem Colisão', 'en-US': 'Zero Collisions' },
  安全无碰撞: { 'zh-CN': '安全无碰撞', 'pt-PT': 'Segurança sem Colisão', 'en-US': 'Collision-Free Safety' },
};

export const MODULE_NAMES_I18N: Record<string, QuadText> = {
  embodiment: { 'zh-CN': '身体与物理世界', 'pt-PT': 'Corpo e Física', 'en-US': 'Embodiment & Physics' },
  perception: { 'zh-CN': '多模态环境感知', 'pt-PT': 'Perceção Ambiental', 'en-US': 'Perception' },
  control: { 'zh-CN': '规划与控制决策', 'pt-PT': 'Planeamento e Controlo', 'en-US': 'Planning & Control' },
  learning: { 'zh-CN': '具身学习与仿真', 'pt-PT': 'Aprendizagem e Simulação', 'en-US': 'Embodied AI & Learning' },
  ethics: { 'zh-CN': '协同应用与安全伦理', 'pt-PT': 'Colaboração e Segurança', 'en-US': 'Collaboration & Safety' },
};

export function localizeSceneName(sceneId: string, rawName: string, locale: Locale): string {
  return resolveQuad(SCENE_NAMES_I18N[sceneId], rawName, locale);
}

export function localizeUnitTitle(unitId: string, rawTitle: string, locale: Locale): string {
  return resolveQuad(UNIT_TITLES_I18N[unitId], rawTitle, locale);
}

export function localizeDomain(rawDomain: string, locale: Locale): string {
  return resolveQuad(DOMAIN_NAMES_I18N[rawDomain], rawDomain, locale);
}

export function localizePackName(packId: string, rawName: string, locale: Locale): string {
  return resolveQuad(PACK_NAMES_I18N[packId], rawName, locale);
}

export function localizeAnchorLabel(rawLabel: string, locale: Locale): string {
  return resolveQuad(ANCHOR_LABELS_I18N[rawLabel], rawLabel, locale);
}

export function localizeModuleName(moduleId: string, rawName: string, locale: Locale): string {
  return resolveQuad(MODULE_NAMES_I18N[moduleId], rawName, locale);
}

/**
 * Localizes dynamic server/curriculum text:
 * - zh-CN: returns as-is
 * - zh-TW: converts Simplified Chinese to idiomatic Traditional Chinese
 * - pt-PT / en-US: matches known phrases/anchors/domains/metrics, otherwise returns text cleanly
 */
export function localizeDynamicText(text: string | null | undefined, locale: Locale): string {
  if (!text) return '';
  if (locale === 'zh-CN') return text;
  if (locale === 'zh-TW') return toTraditionalChinese(text);

  if (ANCHOR_LABELS_I18N[text]) return resolveQuad(ANCHOR_LABELS_I18N[text], text, locale);
  if (DOMAIN_NAMES_I18N[text]) return resolveQuad(DOMAIN_NAMES_I18N[text], text, locale);

  // Common unit-id / grade / rubric patterns
  const gradeMap: Record<string, { 'pt-PT': string; 'en-US': string }> = {
    '三、四年级': { 'pt-PT': '3.º–4.º ano', 'en-US': 'Grades 3–4' },
    '五、六年级': { 'pt-PT': '5.º–6.º ano', 'en-US': 'Grades 5–6' },
    '三至六年级': { 'pt-PT': '3.º–6.º ano', 'en-US': 'Grades 3–6' },
    '小学三四年级': { 'pt-PT': '3.º–4.º ano', 'en-US': 'Grades 3–4' },
    '小学五六年级': { 'pt-PT': '5.º–6.º ano', 'en-US': 'Grades 5–6' },
    初中: { 'pt-PT': 'Ensino Básico (7.º–9.º)', 'en-US': 'Middle School' },
    高中: { 'pt-PT': 'Ensino Secundário', 'en-US': 'High School' },
    '初中 / 高中': { 'pt-PT': 'Básico / Secundário', 'en-US': 'Middle / High School' },
    '任务完成度': { 'pt-PT': 'Conclusão da Tarefa', 'en-US': 'Task Completion' },
    '程序结构清晰': { 'pt-PT': 'Estrutura Clara do Programa', 'en-US': 'Clear Program Structure' },
    '安全规范意识': { 'pt-PT': 'Segurança e Normas', 'en-US': 'Safety Awareness' },
    '参数调优表现': { 'pt-PT': 'Otimização de Parâmetros', 'en-US': 'Parameter Tuning' },
    '完成任务目标': { 'pt-PT': 'Atingir o Objetivo', 'en-US': 'Goal Achievement' },
    '安全无碰撞': { 'pt-PT': 'Operação sem Colisões', 'en-US': 'Collision-Free Run' },
    '积木编排合理': { 'pt-PT': 'Lógica de Blocos', 'en-US': 'Sound Block Logic' },
  };
  if (gradeMap[text]) return gradeMap[text][locale];

  return text;
}
