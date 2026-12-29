import React from 'react';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  LEVEL_LABELS,
  maxOpenParamsForLevel,
  tBillingMode,
  tGrade,
  tLicenseType,
  tOutcome,
  tWorkStatus,
  type BlockCategory,
  type BlockType,
  type DifficultyLevel,
  type HelpRecord,
  type LessonContent,
  type LessonPlanUnitConfig,
  type MeterBillingMode,
  type RubricGrade,
  type RunRecord,
  type SeatDashboardItem,
  type TaskDescription,
} from '@yq-edu/shared';
import { LightweightKinematicBackend, type SceneDefinition } from '@yq-edu/sim-engine';
import type { CURRICULUM_FRAMEWORK, TrainedReplayData } from '@yq-edu/curriculum';
import {
  Users,
  Library,
  ClipboardList,
  MonitorPlay,
  FileText,
  Compass,
  Settings,
  Upload,
  Download,
  Printer,
  Plus,
  Copy,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Maximize2,
  X,
  CheckCircle2,
  Lock,
  Unlock,
  ShieldAlert,
  MonitorOff,
  Keyboard,
  Power,
  BellRing,
  BookOpen,
  Puzzle,
  Info,
  Presentation,
  Undo2,
  UserPlus,
  Archive,
  Hand,
  AlertTriangle,
  Sparkles,
  LogOut,
  Eye,
  Clock,
  Search,
  RefreshCw,
  MoreHorizontal,
  Lightbulb,
  Cpu,
  Zap,
  Award,
  ChevronLeft,
  ChevronRight,
  Layers,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { CourseHeroVisual, getCourseCoverArt, LOOP_STEP_ART } from '../../components/CourseVisuals';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';

import {
  ApiError,
  apiRequest,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
import { useI18n, type Locale } from '../../i18n';

const SECONDARY_TRACK_I18N: Record<
  string,
  Record<'pt-PT' | 'en-US', { grade_band: string; title: string; core_goal: string }>
> = {
  track_junior_foundation: {
    'pt-PT': {
      grade_band: '7.º–8.º ano (sem robô físico)',
      title: 'Percurso Inicial Zero-Hardware · Perceção 3D e Ciclo de Controlo',
      core_goal:
        'Compreender o ciclo "Ver–Pensar–Agir–Feedback" e experiências de variável única através de coordenadas 3D, leque LiDAR e alinhamento laser.',
    },
    'en-US': {
      grade_band: 'Grades 7–8 (No Physical Robot)',
      title: 'Middle School Zero-Hardware Track · 3D Sensing & Control Loop',
      core_goal:
        'Master the See–Think–Act–Feedback loop and single-variable testing using 3D coordinates, LiDAR sectors, and arm laser alignment.',
    },
  },
  track_junior_control: {
    'pt-PT': {
      grade_band: '8.º–9.º ano (ponte para competições e Python)',
      title: 'Algoritmos e Ponte Python · Máquinas de Estados e Perceção',
      core_goal:
        'Dominar ciclos, deteção de cor/medidores/sinais e condicionais if/else, fazendo a transição dos blocos para o fluxo de controlo em Python.',
    },
    'en-US': {
      grade_band: 'Grades 8–9 (Algorithms & Python Bridge)',
      title: 'Algorithms & Python Bridge · State Machines & Multimodal Sensing',
      core_goal:
        'Master loops, color/meter/sign sensing, and if/else branching while transitioning smoothly from visual blocks to Python control flow.',
    },
  },
  track_senior_engineering: {
    'pt-PT': {
      grade_band: '10.º–11.º ano (Secundário / Projetos)',
      title: 'Modelação e Otimização Multiobjetivo · Guardrails e Trade-offs',
      core_goal:
        'Equilibrar eficiência e segurança sem colisões sob obstáculos dinâmicos com modelos ponderados, guardrails determinísticos e ética de IA.',
    },
    'en-US': {
      grade_band: 'Grades 10–11 (High School / Engineering)',
      title: 'System Modeling & Multi-Objective Tuning · Guardrails & Trade-Offs',
      core_goal:
        'Balance speed and collision-free safety under dynamic obstacles using weighted scoring models, deterministic guardrails, and AI ethics.',
    },
  },
};

const FRAMEWORK_PRINCIPLES_I18N: Record<'pt-PT' | 'en-US', readonly string[]> = {
  'pt-PT': [
    'Centrado no ciclo "Perceção–Decisão–Ação–Feedback", substituindo teoria pura por fenómenos 3D e telemetria quantitativa.',
    'Experiência sem hardware: prever primeiro, ajustar uma variável de cada vez e comparar repetições com rigor de engenharia.',
    'Ponte bidirecional Blocos ↔ Python: vista Python ativa por defeito nos níveis L3–L4 para unir rapidez em aula e algoritmos.',
    'Controlo humano em primeiro lugar: guardrails determinísticos de segurança prevalecem sempre sobre a otimização de velocidade.',
  ],
  'en-US': [
    'Anchored on "Sense–Decide–Act–Feedback", replacing abstract lectures with 3D physics phenomena and live quantitative telemetry.',
    'Hardware-free scientific inquiry: predict first, tune one variable at a time, and compare dual-screen replays.',
    'Two-way Blocks ↔ Python bridge: live side-by-side Python view enabled by default in L3–L4 for smooth transition to text coding.',
    'Human-centered collaboration: deterministic safety guardrails always override speed or score optimization.',
  ],
};

const DIMENSION_I18N: Record<
  string,
  Record<'pt-PT' | 'en-US', { focus: string; keyTopics: string[] }>
> = {
  embodiment: {
    'pt-PT': {
      focus: 'Compreender morfologia vs. função, graus de liberdade, espaço de trabalho cinemático e inércia de travagem em modelos virtuais.',
      keyTopics: ['Configurações com rodas / quadrúpede / braço / bípede', 'Graus de liberdade e alcance IK', 'Centro de massa, equilíbrio e travagem'],
    },
    'en-US': {
      focus: 'Understand structure-function mapping, degrees of freedom, kinematic workspace, and braking inertia via virtual robot bodies.',
      keyTopics: ['Wheeled / quadruped / arm / biped form factors', 'Joint DOF & IK reachable workspace', 'Center of mass, balance & braking distance'],
    },
  },
  perception: {
    'pt-PT': {
      focus: 'Entender como telemetria laser, visão de cor e leitura de medidores se convertem em dados digitais e condições lógicas.',
      keyTopics: ['Medição laser e codificação de distância', 'Características RGB e limiares de cor', 'Complementaridade sensorial e falsos positivos'],
    },
    'en-US': {
      focus: 'Understand how virtual LiDAR, color vision, and meter readings translate into digital encodings and logical checks.',
      keyTopics: ['LiDAR ranging & digital distance encoding', 'RGB color features & thresholds', 'Multi-sensor fusion & false-positive filtering'],
    },
  },
  control: {
    'pt-PT': {
      focus: 'Dominar controlo sequencial, ramificações condicionais, ciclos, planeamento de rotas e máquinas de estados em malha fechada.',
      keyTopics: ['Ciclo perceção–decisão–execução', 'Equilíbrio entre distância segura e velocidade', 'Condicionais, ciclos e máquinas de estados'],
    },
    'en-US': {
      focus: 'Master sequential control, conditionals, loops, path planning, and closed-loop finite state machine design.',
      keyTopics: ['Sense–decide–act closed loop', 'Safety distance vs. cruise speed trade-off', 'Conditionals, loops & finite state machines'],
    },
  },
  learning: {
    'pt-PT': {
      focus: 'Compreender otimização de sistemas em simulação zero-hardware por experiências controladas, pesos e comparação de trajetórias.',
      keyTopics: ['Controlo de variável única e revisão lado a lado', 'Qualidade de amostragem, confiança e viés', 'Otimização multiobjetivo e sim-to-real'],
    },
    'en-US': {
      focus: 'Understand system optimization in zero-hardware simulation via controlled trials, scoring weights, and trajectory comparisons.',
      keyTopics: ['Single-variable trials & dual-screen replay', 'Sample quality, confidence & bias analysis', 'Multi-objective weighting & sim-to-real'],
    },
  },
  ethics: {
    'pt-PT': {
      focus: 'Desenvolver consciência de limites de segurança e ética de engenharia em cenários comunitários, escolares e de armazém.',
      keyTopics: ['Guardrails determinísticos contra descontrolo', 'Privacidade em espaços públicos', 'Autonomia responsável e supervisão humana'],
    },
    'en-US': {
      focus: 'Build safety redlines and engineering ethics awareness across community, campus, warehouse, and care scenarios.',
      keyTopics: ['Deterministic safety guardrails', 'Public-space privacy standards', 'Human-in-the-loop accountability'],
    },
  },
};

const TIER_I18N: Record<
  'pt-PT' | 'en-US',
  Array<{
    tier: string;
    grades: string;
    ageRange: string;
    hoursBaseline: string;
    subjectAnchor: string;
    operationStyle: string;
    redline: string;
    outcome: string;
  }>
> = {
  'pt-PT': [
    {
      tier: 'Opcional L0',
      grades: '1.º–2.º ano',
      ageRange: '6–8 anos',
      hoursBaseline: '6 aulas / ano',
      subjectAnchor: 'Literacia digital inicial e hábitos de segurança',
      operationStyle: 'Seleção visual sem código, 100% offline na escola',
      redline: 'Sem código textual; sem modelos conversacionais abertos',
      outcome: 'Distinguir seres vivos de robôs e praticar segurança em espaços públicos',
    },
    {
      tier: 'Nível 1 · Tier 1',
      grades: '3.º–4.º ano',
      ageRange: '8–10 anos',
      hoursBaseline: '≥ 6 aulas / ano',
      subjectAnchor: 'Dados e Codificação, Ciências (Força e Movimento)',
      operationStyle: 'Histórias guiadas + blocos sequenciais + níveis intuitivos',
      redline: 'Jargão controlado; sem fórmulas complexas ou LLMs abertos',
      outcome: 'Entender codificação de distância/cor e o ciclo "Ver–Pensar–Agir"',
    },
    {
      tier: 'Nível 2 · Tier 2',
      grades: '5.º–6.º ano',
      ageRange: '10–12 anos',
      hoursBaseline: '≥ 10 aulas / ano',
      subjectAnchor: 'Algoritmos do Quotidiano, Processos e Controlo',
      operationStyle: 'Condicionais simples + parâmetros precisos + testes controlados',
      redline: 'Foco em blocos gráficos; sem escrita manual de texto ou LLMs abertos',
      outcome: 'Validar controlo de processos e equilibrar velocidade e segurança',
    },
    {
      tier: 'Nível 3 · Tier 3',
      grades: '7.º ano',
      ageRange: '12–13 anos',
      hoursBaseline: '1 aula / quinzena',
      subjectAnchor: 'Coordenadas, números racionais, bases de aprendizagem supervisionada',
      operationStyle: 'Blocos com ciclos/condições + máquina de estados + teste de erros',
      redline: 'Sem cálculo ou matrizes; não armazena biometria vocal de menores',
      outcome: 'Construir ciclos de estados e identificar falsas leituras de sensores',
    },
    {
      tier: 'Nível 4 · Tier 4',
      grades: '8.º ano (9.º opcional)',
      ageRange: '13–14 anos',
      hoursBaseline: '1 aula / quinzena',
      subjectAnchor: 'Física (Mecânica/Ótica), Prática de IoT',
      operationStyle: 'Blocos avançados + vista paralela Python ativa por defeito',
      redline: 'Sem programação de frameworks de deep learning de baixo nível',
      outcome: 'Dominar fusão de sensores, coordenação e transição para código textual',
    },
    {
      tier: 'Nível 5 · Tier 5',
      grades: '10.º ano',
      ageRange: '15–16 anos',
      hoursBaseline: '1 aula / quinzena',
      subjectAnchor: 'Mecânica Newtoniana, Vetores, Dados e Computação (Python)',
      operationStyle: 'Experiências guiadas + Python paralelo + ajuste multiobjetivo',
      redline: 'Alinhado ao currículo do Secundário sem derivações universitárias',
      outcome: 'Compreender restrições de controlo, latência e guardrails determinísticos',
    },
    {
      tier: 'Nível 6 · Tier 6',
      grades: '11.º ano (12.º competições)',
      ageRange: '16–17 anos',
      hoursBaseline: '1 aula / quinzena',
      subjectAnchor: 'Probabilidade e Estatística, Introdução à IA, Otimização',
      operationStyle: 'Desafios abertos + experiência de pesos + revisão ética em 4 eixos',
      redline: 'Integrar restrições físicas, trade-offs de engenharia e ética',
      outcome: 'Desenvolver pensamento sistémico e visão responsável de engenharia de IA',
    },
  ],
  'en-US': [
    {
      tier: 'Optional L0',
      grades: 'Grades 1–2',
      ageRange: 'Ages 6–8',
      hoursBaseline: '6 lessons / year',
      subjectAnchor: 'Early digital literacy & safety habits',
      operationStyle: 'Tap-only visual exploration, zero code, offline LAN',
      redline: 'No text coding; open-ended generative chat disabled',
      outcome: 'Distinguish living beings from robots and build public safety habits',
    },
    {
      tier: 'Tier 1',
      grades: 'Grades 3–4',
      ageRange: 'Ages 8–10',
      hoursBaseline: '≥ 6 lessons / year',
      subjectAnchor: 'Data & Encoding, Science (Force & Motion)',
      operationStyle: 'Story hooks + sequential blocks + simple parameter presets',
      redline: 'Age-appropriate vocabulary; no heavy formulas or open LLMs',
      outcome: 'Grasp digital encoding of distance/color and the See–Think–Act loop',
    },
    {
      tier: 'Tier 2',
      grades: 'Grades 5–6',
      ageRange: 'Ages 10–12',
      hoursBaseline: '≥ 10 lessons / year',
      subjectAnchor: 'Everyday Algorithms, Processes & Control',
      operationStyle: 'Single-level conditionals + precision sliders + controlled trials',
      redline: 'Visual blocks primary; no required text coding or open LLMs',
      outcome: 'Verify closed-loop control and balance speed vs. safety distance',
    },
    {
      tier: 'Tier 3',
      grades: 'Grade 7',
      ageRange: 'Ages 12–13',
      hoursBaseline: '1 lesson / 2 weeks',
      subjectAnchor: 'Coordinate systems, rational numbers, supervised learning basics',
      operationStyle: 'Loops & conditionals + state machines + misread verification',
      redline: 'No calculus or matrix derivations; no voiceprint retention for minors',
      outcome: 'Build closed-loop state machines and diagnose sensor misreads',
    },
    {
      tier: 'Tier 4',
      grades: 'Grade 8 (Grade 9 Elective)',
      ageRange: 'Ages 13–14',
      hoursBaseline: '1 lesson / 2 weeks',
      subjectAnchor: 'Middle School Physics (Mechanics/Optics), IoT Practice',
      operationStyle: 'Advanced closed-loop blocks + default live Python side-by-side',
      redline: 'No low-level deep learning framework coding',
      outcome: 'Master multi-sensor coordination and bridge to text programming',
    },
    {
      tier: 'Tier 5',
      grades: 'Grade 10',
      ageRange: 'Ages 15–16',
      hoursBaseline: '1 lesson / 2 weeks',
      subjectAnchor: 'Newtonian Mechanics, Vectors, Data & Computing (Python)',
      operationStyle: 'Guided physics labs + Python mapping + multi-objective weighting',
      redline: 'Follows high-school curriculum bounds without college-level math',
      outcome: 'Understand control constraints, latency trade-offs, and hard safety guardrails',
    },
    {
      tier: 'Tier 6',
      grades: 'Grade 11 (Grade 12 Comp.)',
      ageRange: 'Ages 16–17',
      hoursBaseline: '1 lesson / 2 weeks',
      subjectAnchor: 'Probability & Statistics, Intro to AI, System Optimization',
      operationStyle: 'Open engineering challenges + weight tuning + 4-axis ethics review',
      redline: 'Balances physical constraints, engineering trade-offs, and safety ethics',
      outcome: 'Develop systems-engineering judgment and responsible AI innovation mindset',
    },
  ],
};

const SAMPLE_LESSON_I18N: Record<
  string,
  Record<
    'pt-PT' | 'en-US',
    {
      gradeBand: string;
      title: string;
      robotBody: string;
      scene: string;
      corePrinciples: string[];
      hookStory: string;
      ethicsTakeaway: string;
    }
  >
> = {
  M1: {
    'pt-PT': {
      gradeBand: '7.º ano (Intro Zero-Hardware)',
      title: 'Medição Laser e Travagem: Desvio Dinâmico em Passagem Comunitária',
      robotBody: 'Cão Robô Quadrúpede (QUAD-GO2)',
      scene: 'Via Comunitária Inteligente (3D)',
      corePrinciples: ['Coordenadas 3D e ângulo de rumo', 'Codificação digital de distância LiDAR', 'Velocidade, inércia e distância de travagem'],
      hookStory: 'Sem precisar de um robô físico, reproduz colisões em linha reta e paragens de segurança em 3D para provar que "ver o obstáculo ≠ conseguir travar".',
      ethicsTakeaway: 'Em espaços públicos, a distância de segurança é uma restrição absoluta que nenhum objetivo de eficiência pode violar.',
    },
    'en-US': {
      gradeBand: 'Grade 7 (Zero-Hardware Intro)',
      title: 'LiDAR Ranging & Braking Margin: Community Path Obstacle Avoidance',
      robotBody: 'Quadruped Patrol Robot (QUAD-GO2)',
      scene: 'Smart Community Main Path (3D Sim)',
      corePrinciples: ['3D coordinates & heading angle transforms', 'Digital LiDAR distance encoding', 'Coupling of speed, inertia & braking distance'],
      hookStory: 'Without buying physical robots, reproduce straight-line bumps and safety-guard stops in 3D to prove quantitatively that seeing an obstacle does not guarantee stopping in time.',
      ethicsTakeaway: 'Safety distance is a hard constraint in public walkways—no speed metric may override it.',
    },
  },
  M2: {
    'pt-PT': {
      gradeBand: '7.º–8.º ano (Algoritmos e Perceção)',
      title: 'Espaço Alcançável: Ciclo de Triagem Visual com Braço de 6 Eixos',
      robotBody: 'Braço Robótico de Mesa (ARM-SO101)',
      scene: 'Bancada de Triagem em Armazém (3D)',
      corePrinciples: ['Restrições de cinemática inversa (IK)', 'Classificação por intervalos RGB', 'Condicionais e limiar de altura de captura'],
      hookStory: 'Observa o laser vertical da garra e desvios de altura para compreender a geometria por trás de falhar a peça ou tocar na mesa.',
      ethicsTakeaway: 'Sistemas de triagem industrial exigem barreiras físicas e de software para proteger operadores.',
    },
    'en-US': {
      gradeBand: 'Grades 7–8 (Algorithms & Sensing)',
      title: 'Kinematic Workspace: 6-DOF Robotic Arm Visual Sorting Loop',
      robotBody: 'Desktop Collaborative Arm (ARM-SO101)',
      scene: 'Smart Warehouse Sorting Bench (3D Sim)',
      corePrinciples: ['Multi-DOF inverse kinematics (IK) bounds', 'RGB color range classification', 'Conditional branches & valid pick-height thresholds'],
      hookStory: 'Observe the gripper vertical laser and height offsets in 3D to understand the geometry behind missing too high or scraping the bench too low.',
      ethicsTakeaway: 'Industrial sorting arms require both physical and software safety fences to protect operators.',
    },
  },
  M3: {
    'pt-PT': {
      gradeBand: '8.º–9.º ano (Ponte Python)',
      title: 'Ciclos e Leitura de Medidores: Máquina de Estados de Segurança Escolar',
      robotBody: 'Cão Robô Quadrúpede (QUAD-GO2)',
      scene: 'Corredor do Campus Inteligente (3D)',
      corePrinciples: ['Leitura de valores via read_meter', 'Transições de estado if/else', 'Mapeamento em tempo real Blocos ↔ API Python'],
      hookStory: 'Abstrai rondas repetitivas numa máquina de estados com ciclos e condições, acompanhando o código Python ao lado em tempo real.',
      ethicsTakeaway: 'Inspeções de segurança devem validar leituras anómalas de sensores para evitar falsos alarmes ou falhas críticas.',
    },
    'en-US': {
      gradeBand: 'Grades 8–9 (Python Bridge)',
      title: 'Loops & Meter Reading: Campus Fire-Safety Inspection State Machine',
      robotBody: 'Quadruped Patrol Robot (QUAD-GO2)',
      scene: 'Smart Campus Corridor (3D Sim)',
      corePrinciples: ['read_meter numeric telemetry acquisition', 'if/else conditional state transitions', 'Real-time block-to-Python API mapping'],
      hookStory: 'Turn repetitive patrol routes into a clean loop and conditional state machine while reading synchronized Python code side by side.',
      ethicsTakeaway: 'Fire and safety patrols must validate sensor outliers to avoid missed hazards or false alarms.',
    },
  },
  H1: {
    'pt-PT': {
      gradeBand: '10.º ano (Restrições de Sistema)',
      title: 'Resolução de Conflitos com Peões e Guardrails Determinísticos',
      robotBody: 'Cão Robô Quadrúpede (QUAD-GO2)',
      scene: 'Via Comunitária Noturna Mista (3D)',
      corePrinciples: ['Espera relativa perante obstáculos móveis', 'Guardrails determinísticos (direito de veto)', 'Fluxo Python e rastreabilidade de eventos'],
      hookStory: 'Perante peões imprevisíveis, valida como ceder passagem e retomar com via livre concilia zero colisões com o limite de tempo.',
      ethicsTakeaway: 'As regras de segurança fundamentais de sistemas autónomos devem ser determinísticas e nunca substituídas por modelos caixa-negra.',
    },
    'en-US': {
      gradeBand: 'Grade 10 (System Constraints)',
      title: 'Dynamic Pedestrian Conflict Resolution & Deterministic Safety Guardrails',
      robotBody: 'Quadruped Patrol Robot (QUAD-GO2)',
      scene: 'Nighttime Mixed Community Walkway (3D Sim)',
      corePrinciples: ['Yielding to moving obstacles', 'Deterministic safety guardrails (hard veto)', 'Python control flow & event log traceability'],
      hookStory: 'Facing unpredictable moving pedestrians, test how yielding and resuming once clear achieves both zero collisions and on-time completion.',
      ethicsTakeaway: 'Core safety rules in autonomous systems must be hardcoded deterministically rather than left to black-box models.',
    },
  },
  H2: {
    'pt-PT': {
      gradeBand: '11.º ano (Trade-offs de Engenharia)',
      title: 'Otimização Multiobjetivo: Equilíbrio de Pareto em Patrulha Completa',
      robotBody: 'Biblioteca Multi-Robô Virtual',
      scene: 'Cenários Campus / Armazém / Comunidade',
      corePrinciples: ['Modelo ponderado Conclusão / Tempo / Segurança', 'Variável única e comparação de trajetórias', 'Ética de sistemas e fronteiras de privacidade'],
      hookStory: 'Ajusta pesos de avaliação e estratégias de velocidade/rota para analisar quantitativamente eficiência vs. margem de segurança em múltiplas repetições.',
      ethicsTakeaway: 'Engenharia de IA responsável exige explicabilidade, dados locais e respeito pela privacidade, além da pontuação máxima.',
    },
    'en-US': {
      gradeBand: 'Grade 11 (Engineering Trade-Offs)',
      title: 'Multi-Objective Weight Tuning: Full-Scene Patrol Pareto Trade-Offs',
      robotBody: 'Multi-Robot Virtual Sim Library',
      scene: 'Campus / Warehouse / Community Scenes',
      corePrinciples: ['Weighted Completion / Time / Safety model', 'Single-variable trials & dual-screen trajectory diff', 'Systems ethics & privacy boundary audit'],
      hookStory: 'Adjust scoring weights and speed/path strategies across replay iterations to quantify the trade-off between task efficiency and safety margin.',
      ethicsTakeaway: 'Responsible AI engineering balances peak performance with explainability, local data custody, and public privacy.',
    },
  },
};

const PACING_I18N: Record<
  'pt-PT' | 'en-US',
  {
    guided45: Array<{ phase: string; minutes: string; desc: string }>;
    inquiry45: Array<{ phase: string; minutes: string; desc: string }>;
  }
> = {
  'pt-PT': {
    guided45: [
      { phase: 'Contexto e Motivação', minutes: '5 min', desc: 'Apresentar o cenário real e restrições ambientais, definindo o objetivo 3D da aula.' },
      { phase: 'Princípio Ver·Pensar·Agir', minutes: '8 min', desc: 'Explicar a física/controlo central e realizar a previsão pré-experiência.' },
      { phase: 'Prática e Ajuste Guiado', minutes: '20 min', desc: 'Programar ajustando uma variável de cada vez, observando sensores 3D e Python.' },
      { phase: 'Projeção e Revisão', minutes: '7 min', desc: 'Submeter soluções e comparar no ecrã grande trajetórias de sucesso e colisão.' },
      { phase: 'Quiz e Ética', minutes: '5 min', desc: 'Concluir o quiz para ganhar a medalha e debater limites de segurança.' },
    ],
    inquiry45: [
      { phase: 'Problema de Engenharia', minutes: '4 min', desc: 'Analisar restrições multiobjetivo (eficiência, segurança, estabilidade) e pesos.' },
      { phase: 'Experiência Base', minutes: '14 min', desc: 'Fazer previsão, executar a linha de base e identificar gargalos no Python e 3D.' },
      { phase: 'Otimização Aberta', minutes: '20 min', desc: 'Refatorar rotas, guardrails e pesos de pontuação em várias iterações.' },
      { phase: 'Debate e Revisão Ética', minutes: '7 min', desc: 'Comparar as melhores trajetórias no ecrã e debater ética e segurança.' },
    ],
  },
  'en-US': {
    guided45: [
      { phase: 'Scenario Hook', minutes: '5 min', desc: 'Present real-world context and constraints to clarify the 3D lab goal.' },
      { phase: 'See·Think·Act Lesson', minutes: '8 min', desc: 'Explain core physics/control principles and complete the pre-lab prediction.' },
      { phase: 'Guided Lab Tuning', minutes: '20 min', desc: 'Build blocks, tune one variable at a time, and inspect live 3D sensors & Python.' },
      { phase: 'Demo & Dual Replay', minutes: '7 min', desc: 'Submit solutions and compare winning vs. collision trajectories on the big screen.' },
      { phase: 'Quiz & Ethics', minutes: '5 min', desc: 'Complete the concept quiz to earn the badge and discuss safety boundaries.' },
    ],
    inquiry45: [
      { phase: 'Engineering Brief', minutes: '4 min', desc: 'Analyze real-world multi-objective constraints (speed, safety, stability) and weights.' },
      { phase: 'Baseline Comparison', minutes: '14 min', desc: 'Predict outcomes, run baseline code, and pinpoint bottlenecks in Python & 3D.' },
      { phase: 'Open Optimization', minutes: '20 min', desc: 'Redesign paths, safety guards, and scoring weights across iterative replays.' },
      { phase: 'Debrief & Ethics Audit', minutes: '7 min', desc: 'Compare top solutions vs. edge failures and complete the quiz & ethics review.' },
    ],
  },
};

function formatMinutes(raw: string, locale: Locale, tDyn: (s: string) => string): string {
  if (locale === 'zh-CN') return raw;
  if (locale === 'zh-TW') return tDyn(raw);
  return raw.replace(/\s*分钟/g, ' min');
}


export const TeacherLibraryTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { locale, tx, tLevel, tRobot, tScene, tUnit, tDomain, tPack, tModule, tDyn } = useI18n();
  const {
    addUnitToPrep,
    allCatalogUnits,
    catalogUnits,
    curriculumFramework,
    detailTab,
    filters,
    frameworkTab,
    libraryView,
    moduleFilter,
    onlyUnlocked,
    openStudentPreview,
    secondaryTracks,
    selectedCatalogUnit,
    selectedDimId,
    selectedSampleIdx,
    selectedTierIdx,
    setDetailTab,
    setDocModal,
    setFilters,
    setFrameworkTab,
    setLectureModal,
    setLibraryView,
    setModuleFilter,
    setOnlyUnlocked,
    setSelectedDimId,
    setSelectedSampleIdx,
    setSelectedTierIdx,
    setSelectedUnitId,
    tab,
    virtualRobots,
  } = ctx;
  return (
    <>
      {secondaryTracks.length > 0 && (
        <div className="mb-5 rounded-2xl border border-[#CBD5E1] bg-gradient-to-br from-[#F8FAFC] to-[#EFF6FF]/65 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-[#0F172A]">
                {tx(
                  '初高中无真机 3D 虚拟仿真三大实训轨道',
                  '3 Percursos de Simulação 3D Sem Hardware (Básico e Secundário)',
                  '3 Hardware-Free 3D Virtual Lab Tracks (Middle & High School)',
                  '初高中無真機 3D 虛擬仿真三大實訓軌道',
                )}
              </h2>
              <p className="text-xs text-[#475569]">
                {tx(
                  '无需实体机器人 · 浏览器确定性 3D 仿真 · 默认开启「积木 ↔ Python 实时对照」',
                  'Zero dependência de robôs físicos · Simulação determinística no navegador · Vista "Blocos ↔ Python" ativa',
                  'No physical robot hardware required · Deterministic browser 3D sim · Live "Blocks ↔ Python" view on by default',
                  '無需實體機器人 · 瀏覽器確定性 3D 仿真 · 預設開啟「積木 ↔ Python 即時對照」',
                )}
              </p>
            </div>
            <span className="rounded-full bg-[#0E3386] px-2.5 py-0.5 text-[11px] font-bold text-white">
              {tx(
                `${virtualRobots.length} 类虚拟本体`,
                `${virtualRobots.length} Robôs Virtuais`,
                `${virtualRobots.length} Virtual Robots`,
                `${virtualRobots.length} 類虛擬本體`,
              )}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {secondaryTracks.map((tr) => {
              const locTrack =
                locale === 'pt-PT' || locale === 'en-US'
                  ? SECONDARY_TRACK_I18N[tr.track_id]?.[locale]
                  : undefined;
              return (
                <div key={tr.track_id} className="rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs">
                  <div className="text-[11px] font-bold text-[#EA5B18]">
                    {locTrack?.grade_band ?? tDyn(tr.grade_band)}
                  </div>
                  <div className="mt-1 text-xs font-black text-[#0F172A]">
                    {locTrack?.title ?? tDyn(tr.title)}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#475569]">
                    {locTrack?.core_goal ?? tDyn(tr.core_goal)}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {tr.recommended_unit_ids.slice(0, 4).map((uid) => (
                      <button
                        key={uid}
                        type="button"
                        onClick={() => {
                          setLibraryView('units');
                          setSelectedUnitId(uid);
                        }}
                        className="rounded-md bg-[#EFF3F8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0E3386] hover:bg-[#DCE5F7] cursor-pointer"
                      >
                        {uid}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
          {tab === 'library' && (() => {
            const visibleCatalogUnits = catalogUnits.filter((u) => {
              if (onlyUnlocked && !u.authorized) return false;
              if (moduleFilter !== 'all' && u.module_id !== moduleFilter) return false;
              return true;
            });
            const unlockedCount = catalogUnits.filter((u) => u.authorized).length;
            return (
              <div className="space-y-4">
                {/* 顶部视图切换条：48 课实训目录 vs 具身智能课程体系总览 */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                  <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
                    <button
                      type="button"
                      onClick={() => setLibraryView('units')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'units'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <Library className="h-4 w-4" />
                      {tx('48 课实训目录', 'Catálogo (48 Aulas)', '48-Lesson Catalog', '48 課實訓目錄')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryView('framework')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'framework'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <GraduationCap className="h-4 w-4" />
                      {tx('具身智能课程体系总览', 'Estrutura Curricular', 'Curriculum Framework', '具身智能課程體系總覽')}
                    </button>
                  </div>

                  {libraryView === 'units' && curriculumFramework && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setModuleFilter('all')}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                          moduleFilter === 'all'
                            ? 'bg-[#252C34] text-white'
                            : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                        }`}
                      >
                        {tx('全部维度', 'Todas as Dimensões', 'All Pillars', '全部維度')}
                      </button>
                      {curriculumFramework.fiveDimensions.map((dim) => (
                        <button
                          key={dim.id}
                          type="button"
                          onClick={() => setModuleFilter(dim.id)}
                          className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                            moduleFilter === dim.id
                              ? 'bg-[#0E3386] text-white'
                              : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                          }`}
                        >
                          {dim.order}. {tModule(dim.id, dim.name)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 视图 A：具身智能课程体系交互浏览器（4 标签页，告别超长文档滚动） */}
                {libraryView === 'framework' && curriculumFramework && (() => {
                  const activeDim =
                    curriculumFramework.fiveDimensions.find((d) => d.id === selectedDimId) ??
                    curriculumFramework.fiveDimensions[0];
                  const activeDimUnits = allCatalogUnits.filter((u) => u.module_id === activeDim.id);
                  const safeTierIdx = Math.min(selectedTierIdx, curriculumFramework.sixTiers.length - 1);
                  const activeTier = curriculumFramework.sixTiers[safeTierIdx];
                  const activeSample =
                    curriculumFramework.sampleLessons[Math.min(selectedSampleIdx, curriculumFramework.sampleLessons.length - 1)];
                  const locActiveDim =
                    locale === 'pt-PT' || locale === 'en-US' ? DIMENSION_I18N[activeDim.id]?.[locale] : undefined;
                  const locActiveTier =
                    locale === 'pt-PT' || locale === 'en-US' ? TIER_I18N[locale][safeTierIdx] : undefined;
                  const locActiveSample =
                    locale === 'pt-PT' || locale === 'en-US'
                      ? SAMPLE_LESSON_I18N[activeSample.code]?.[locale]
                      : undefined;
                  const principlesList =
                    locale === 'pt-PT' || locale === 'en-US'
                      ? FRAMEWORK_PRINCIPLES_I18N[locale]
                      : curriculumFramework.principles.map((p) => tDyn(p));

                  return (
                    <div className="space-y-4 pb-2">
                      {/* 紧凑顶部主线横幅 + 4 项子导航标签 */}
                      <div className="rounded-2xl bg-gradient-to-r from-[#0E3386] via-[#1746A2] to-[#1E3A8A] px-5 py-4 text-white shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold text-blue-200">
                              {tx(
                                `${curriculumFramework.publisher} · 学术指导：${curriculumFramework.academicSupport}`,
                                'Zhuhai YuanQee Technology (YUANQEE) · Orientação Académica: Lab. de Computação Espacial Fiável e IA Incorporada (Univ. de Jinan)',
                                'Zhuhai YuanQee Technology (YUANQEE) · Academic Advisor: Jinan University Trustworthy Spatial Computing & Embodied AI Lab',
                                `${tDyn(curriculumFramework.publisher)} · 學術指導：${tDyn(curriculumFramework.academicSupport)}`,
                              )}
                            </div>
                            <h2 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">
                              {tx(
                                `核心主线：${curriculumFramework.theme}`,
                                'Eixo Central: Ver, Pensar, Agir — Dominar o Ciclo de IA Incorporada em 3D',
                                'Core Theme: See, Think, Act — Master the Embodied AI Loop in 3D Sim',
                                `核心主線：${tDyn(curriculumFramework.theme)}`,
                              )}
                            </h2>
                          </div>
                          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-white/12 p-1 backdrop-blur-xs">
                            {(
                              [
                                { id: 'dimensions', label: tx('五维图谱', '5 Dimensões', '5 Pillars', '五維圖譜') },
                                { id: 'tiers', label: tx('六阶分龄', '6 Níveis', '6 Age Tiers', '六階分齡') },
                                { id: 'samples', label: tx('五大示范课', '5 Aulas Modelo', '5 Sample Lessons', '五大示範課') },
                                { id: 'pacing', label: tx('45 分钟节奏', 'Ritmo 45 min', '45-Min Pacing', '45 分鐘節奏') },
                              ] as const
                            ).map((ft) => (
                              <button
                                key={ft.id}
                                type="button"
                                onClick={() => setFrameworkTab(ft.id)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                                  frameworkTab === ft.id
                                    ? 'bg-white text-[#0E3386] shadow-xs'
                                    : 'text-blue-100 hover:bg-white/10 hover:text-white'
                                }`}
                              >
                                {ft.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          {principlesList.map((p, idx) => (
                            <div key={idx} className="flex items-start gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] leading-snug text-blue-50">
                              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#EA5B18] text-[10px] font-black text-white">
                                {idx + 1}
                              </span>
                              <span>{p}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* 标签 1：五维螺旋图谱（点击任意维度下方实时联动该维度知识要点与实训单元） */}
                      {frameworkTab === 'dimensions' && (
                        <div className="space-y-4">
                          <div className="grid gap-3 md:grid-cols-5">
                            {curriculumFramework.fiveDimensions.map((dim) => {
                              const count = allCatalogUnits.filter((u) => u.module_id === dim.id).length;
                              const isSel = activeDim.id === dim.id;
                              const locDim =
                                locale === 'pt-PT' || locale === 'en-US' ? DIMENSION_I18N[dim.id]?.[locale] : undefined;
                              return (
                                <button
                                  key={dim.id}
                                  type="button"
                                  onClick={() => setSelectedDimId(dim.id)}
                                  className={`flex flex-col justify-between rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                                    isSel
                                      ? 'border-[#0E3386] bg-[#EEF3FD]/70 shadow-sm'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/40'
                                  }`}
                                >
                                  <div>
                                    <div className="flex items-center justify-between">
                                      <span
                                        className={`inline-flex h-6 w-6 items-center justify-center rounded-lg text-xs font-black ${
                                          isSel ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'
                                        }`}
                                      >
                                        {dim.order}
                                      </span>
                                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#475569] ring-1 ring-[#E2E8F0]">
                                        {tx(`${count} 课`, `${count} aulas`, `${count} lessons`, `${count} 課`)}
                                      </span>
                                    </div>
                                    <div className="mt-2.5 text-[15px] font-black text-[#0F172A]">
                                      {tModule(dim.id, dim.name)}
                                    </div>
                                    {locale !== 'en-US' && (
                                      <div className="text-[11px] font-medium text-[#64748B]">{dim.enName}</div>
                                    )}
                                    <p className="mt-1.5 text-xs leading-relaxed text-[#334155]">
                                      {locDim?.focus ?? tDyn(dim.focus)}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* 选中维度的聚焦面板：知识要点 + 对应实训单元快捷预览 */}
                          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded-md bg-[#0E3386] px-2 py-0.5 text-xs font-black text-white">
                                    {tx(`维度 ${activeDim.order}`, `Dimensão ${activeDim.order}`, `Pillar ${activeDim.order}`, `維度 ${activeDim.order}`)}
                                  </span>
                                  <h3 className="text-lg font-black text-[#0F172A]">
                                    {tModule(activeDim.id, activeDim.name)}
                                  </h3>
                                  {locale !== 'en-US' && (
                                    <span className="text-xs font-semibold text-[#64748B]">{activeDim.enName}</span>
                                  )}
                                </div>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {(locActiveDim?.keyTopics ?? activeDim.keyTopics.map((tp) => tDyn(tp))).map((topic, idx) => (
                                    <span key={idx} className="rounded-lg bg-[#F5F8FF] px-2.5 py-1 text-xs font-bold text-[#0E3386] ring-1 ring-[#DCE6F7]">
                                      {topic}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setModuleFilter(activeDim.id);
                                  setLibraryView('units');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#D44D0F] cursor-pointer"
                              >
                                {tx(
                                  `在目录中筛选全部 ${activeDimUnits.length} 课`,
                                  `Filtrar todas as ${activeDimUnits.length} aulas no catálogo`,
                                  `Filter all ${activeDimUnits.length} lessons in catalog`,
                                  `在目錄中篩選全部 ${activeDimUnits.length} 課`,
                                )}
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                              {activeDimUnits.slice(0, 8).map((u) => (
                                <button
                                  key={u.unit_id}
                                  type="button"
                                  onClick={() => {
                                    setModuleFilter(activeDim.id);
                                    setSelectedUnitId(u.unit_id);
                                    setLibraryView('units');
                                  }}
                                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3 text-left transition hover:border-[#0E3386] hover:bg-white cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-mono text-[10.5px] font-bold text-[#64748B]">{u.unit_id}</span>
                                    <span className="text-[10.5px] font-bold text-[#0E3386]">{tLevel(u.levels.default).title}</span>
                                  </div>
                                  <div className="mt-1 truncate text-sm font-extrabold text-[#0F172A]">
                                    {tUnit(u.unit_id, u.title)}
                                  </div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">
                                    {tScene(u.scene_id, u.scene_name)} · {tRobot(u.model_id).shortName}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 2：六阶精准分龄（左阶梯选择器 + 右聚焦详情卡，取代拥挤长表） */}
                      {frameworkTab === 'tiers' && activeTier && (
                        <div className="grid gap-4 lg:grid-cols-12">
                          <div className="space-y-1.5 lg:col-span-4">
                            {curriculumFramework.sixTiers.map((t, idx) => {
                              const active = selectedTierIdx === idx;
                              const locT =
                                locale === 'pt-PT' || locale === 'en-US' ? TIER_I18N[locale][idx] : undefined;
                              return (
                                <button
                                  key={t.tier}
                                  type="button"
                                  onClick={() => setSelectedTierIdx(idx)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-4 py-2.5 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-2xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <span className={`whitespace-nowrap text-xs font-black ${active ? 'text-[#0E3386]' : 'text-[#475569]'}`}>
                                        {locT?.tier ?? tDyn(t.tier)}
                                      </span>
                                      <span className="text-sm font-extrabold text-[#0F172A]">
                                        {locT?.grades ?? tDyn(t.grades)}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                                      {locT?.ageRange ?? tDyn(t.ageRange)} · {locT?.hoursBaseline ?? tDyn(t.hoursBaseline)}
                                    </div>
                                  </div>
                                  <ChevronRight className={`h-4 w-4 ${active ? 'text-[#0E3386]' : 'text-[#CBD5E1]'}`} />
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:col-span-8">
                            <div className="space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6] pb-3">
                                <div>
                                  <span className="rounded-md bg-[#0E3386] px-2.5 py-0.5 text-xs font-black text-white">
                                    {locActiveTier?.tier ?? tDyn(activeTier.tier)}
                                  </span>
                                  <h3 className="mt-1.5 text-2xl font-black text-[#0F172A]">
                                    {locActiveTier?.grades ?? tDyn(activeTier.grades)}
                                    {tx(
                                      `（${activeTier.ageRange}）`,
                                      ` (${locActiveTier?.ageRange ?? activeTier.ageRange})`,
                                      ` (${locActiveTier?.ageRange ?? activeTier.ageRange})`,
                                      `（${tDyn(activeTier.ageRange)}）`,
                                    )}
                                  </h3>
                                </div>
                                <span className="rounded-xl bg-[#EAEFFA] px-3.5 py-1.5 text-xs font-extrabold text-[#0E3386]">
                                  {tx('课时基线：', 'Carga horária: ', 'Baseline Hours: ', '課時基線：')}
                                  {locActiveTier?.hoursBaseline ?? tDyn(activeTier.hoursBaseline)}
                                </span>
                              </div>

                              <div className="grid gap-3 sm:grid-cols-2">
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">
                                    {tx('跨学科与课标衔接', 'Articulação Curricular', 'Curriculum & Subject Alignment', '跨學科與課標銜接')}
                                  </div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {locActiveTier?.subjectAnchor ?? tDyn(activeTier.subjectAnchor)}
                                  </p>
                                </div>
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">
                                    {tx('实训交互形态', 'Formato de Interação', 'Lab Interaction Mode', '實訓互動形態')}
                                  </div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {locActiveTier?.operationStyle ?? tDyn(activeTier.operationStyle)}
                                  </p>
                                </div>
                              </div>

                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#9A3412]">
                                  <ShieldAlert className="h-4 w-4 text-[#EA5B18]" />
                                  {tx('适龄合规红线', 'Limites Etários e Conformidade', 'Age-Appropriate Guardrails', '適齡合規紅線')}
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">
                                  {locActiveTier?.redline ?? tDyn(activeTier.redline)}
                                </p>
                              </div>

                              <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/70 p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#1D5C3B]">
                                  <Award className="h-4 w-4" />
                                  {tx('核心学习产出', 'Resultados de Aprendizagem', 'Core Learning Outcomes', '核心學習產出')}
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">
                                  {locActiveTier?.outcome ?? tDyn(activeTier.outcome)}
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 3：五大典型本体 45 分钟示范课精讲 */}
                      {frameworkTab === 'samples' && activeSample && (
                        <div className="space-y-4">
                          <div className="grid gap-2 sm:grid-cols-5">
                            {curriculumFramework.sampleLessons.map((sl, idx) => {
                              const active = selectedSampleIdx === idx;
                              const locSl =
                                locale === 'pt-PT' || locale === 'en-US'
                                  ? SAMPLE_LESSON_I18N[sl.code]?.[locale]
                                  : undefined;
                              return (
                                <button
                                  key={sl.code}
                                  type="button"
                                  onClick={() => setSelectedSampleIdx(idx)}
                                  className={`rounded-2xl border-2 p-3 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className={`rounded px-1.5 py-0.5 font-mono text-xs font-black ${active ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'}`}>
                                      {sl.code}
                                    </span>
                                    <span className="truncate text-[10.5px] font-bold text-[#64748B]">
                                      {locSl?.gradeBand ?? tDyn(sl.gradeBand)}
                                    </span>
                                  </div>
                                  <div className="mt-1.5 truncate text-xs font-black text-[#0F172A]">
                                    {locSl?.robotBody ?? tDyn(sl.robotBody)}
                                  </div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">
                                    {locSl?.scene ?? tDyn(sl.scene)}
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:grid-cols-12">
                            <div className="space-y-4 lg:col-span-7">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-lg bg-[#0E3386] px-2.5 py-0.5 font-mono text-xs font-black text-white">
                                  {tx(`示范课 ${activeSample.code}`, `Aula Modelo ${activeSample.code}`, `Sample ${activeSample.code}`, `示範課 ${activeSample.code}`)}
                                </span>
                                <span className="rounded-lg bg-[#FFF3EC] px-2.5 py-0.5 text-xs font-bold text-[#9A3412]">
                                  {locActiveSample?.gradeBand ?? tDyn(activeSample.gradeBand)}
                                </span>
                                <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-0.5 text-xs font-bold text-[#334155]">
                                  {locActiveSample?.robotBody ?? tDyn(activeSample.robotBody)} · {locActiveSample?.scene ?? tDyn(activeSample.scene)}
                                </span>
                              </div>
                              <h3 className="text-2xl font-black leading-snug text-[#0F172A]">
                                {locActiveSample?.title ?? tDyn(activeSample.title)}
                              </h3>
                              <div className="rounded-2xl bg-[#F8FAFC] p-4">
                                <div className="text-xs font-extrabold text-[#0E3386]">
                                  {tx('真实问题与情境导入', 'Contexto Real e Motivação', 'Real-World Context & Hook', '真實問題與情境匯入')}
                                </div>
                                <p className="mt-1.5 text-sm leading-relaxed font-medium text-[#334155]">
                                  {locActiveSample?.hookStory ?? tDyn(activeSample.hookStory)}
                                </p>
                              </div>
                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="text-xs font-extrabold text-[#9A3412]">
                                  {tx('伦理与安全思辨', 'Ética e Segurança', 'Safety & Ethics Takeaway', '倫理與安全思辨')}
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">
                                  {locActiveSample?.ethicsTakeaway ?? tDyn(activeSample.ethicsTakeaway)}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-col justify-between rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] p-5 lg:col-span-5">
                              <div>
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0E3386]">
                                  <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                                  {tx('本课核心具身原理拆解', 'Princípios Fundamentais', 'Core Embodied Principles', '本課核心具身原理拆解')}
                                </div>
                                <div className="mt-3 space-y-2.5">
                                  {(locActiveSample?.corePrinciples ?? activeSample.corePrinciples.map((cp) => tDyn(cp))).map((cp, idx) => (
                                    <div key={idx} className="flex items-start gap-2.5 rounded-xl bg-white p-3 text-sm font-bold text-[#0F172A] shadow-2xs ring-1 ring-[#E2E8F0]">
                                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E3386] text-xs font-black text-white">
                                        {idx + 1}
                                      </span>
                                      <span>{cp}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                              <div className="mt-4 border-t border-[#DCE6F7] pt-3 text-xs font-semibold text-[#475569]">
                                {tx(
                                  '建议配合左侧 45 分钟标准节拍与教室 4 页授课课件开展教学。',
                                  'Recomendado usar em conjunto com o ritmo de 45 minutos e os 4 diapositivos de aula.',
                                  'Recommended to pair with the 45-minute pacing guide and 4-slide classroom deck.',
                                  '建議配合左側 45 分鐘標準節拍與教室 4 頁授課課件開展教學。',
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 4：45 分钟可视化课堂时间轴（比例彩条 + 双模型对比） */}
                      {frameworkTab === 'pacing' && (
                        <div className="grid gap-4 lg:grid-cols-2">
                          {(
                            [
                              {
                                key: 'guided45',
                                title: tx(
                                  '45 分钟引导探究节奏（小学 / 初中）',
                                  'Ritmo Guiado 45 min (Primário / Básico)',
                                  '45-Min Guided Inquiry Pacing (Elementary / Middle)',
                                  '45 分鐘引導探究節奏（小學 / 初中）',
                                ),
                                subtitle: tx('先预测 · 再动手 · 再复盘', 'Prever · Testar · Rever', 'Predict · Build · Debrief', '先預測 · 再動手 · 再覆盤'),
                                accent: '#0E3386',
                                softBg: 'bg-[#F8FAFC]',
                                badgeCls: 'bg-[#0E3386]',
                                colors: ['bg-[#3B82F6]', 'bg-[#6366F1]', 'bg-[#0E3386]', 'bg-[#EA5B18]', 'bg-[#236B46]'],
                                steps:
                                  locale === 'pt-PT' || locale === 'en-US'
                                    ? PACING_I18N[locale].guided45
                                    : curriculumFramework.pacingModels.guided45.map((st) => ({
                                        phase: tDyn(st.phase),
                                        minutes: tDyn(st.minutes),
                                        desc: tDyn(st.desc),
                                      })),
                              },
                              {
                                key: 'inquiry45',
                                title: tx(
                                  '45 分钟工程进阶节奏（高年级 / 高中）',
                                  'Ritmo de Engenharia 45 min (Secundário)',
                                  '45-Min Engineering Pacing (Upper / High School)',
                                  '45 分鐘工程進階節奏（高年級 / 高中）',
                                ),
                                subtitle: tx(
                                  '代码对照 · 权重权衡 · 伦理审查',
                                  'Python Paralelo · Pesos · Revisão Ética',
                                  'Python View · Weight Tuning · Ethics Audit',
                                  '程式碼對照 · 權重權衡 · 倫理審查',
                                ),
                                accent: '#9A3412',
                                softBg: 'bg-[#FFF9F5]',
                                badgeCls: 'bg-[#EA5B18]',
                                colors: ['bg-[#EA5B18]', 'bg-[#0E3386]', 'bg-[#1D4ED8]', 'bg-[#236B46]'],
                                steps:
                                  locale === 'pt-PT' || locale === 'en-US'
                                    ? PACING_I18N[locale].inquiry45
                                    : curriculumFramework.pacingModels.inquiry45.map((st) => ({
                                        phase: tDyn(st.phase),
                                        minutes: tDyn(st.minutes),
                                        desc: tDyn(st.desc),
                                      })),
                              },
                            ] as const
                          ).map((model) => {
                            const minsList = model.steps.map((s) => parseInt(s.minutes, 10) || 10);
                            const totalM = minsList.reduce((a, b) => a + b, 0) || 45;
                            return (
                              <div key={model.key} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-[15.5px] font-black leading-snug" style={{ color: model.accent }}>{model.title}</span>
                                  <span className="text-xs font-semibold text-[#64748B]">{model.subtitle}</span>
                                </div>
                                {/* 比例时间进度条 */}
                                <div className="mt-3 flex h-7 w-full overflow-hidden rounded-xl bg-[#EEF2F6]">
                                  {model.steps.map((st, idx) => (
                                    <div
                                      key={idx}
                                      style={{ width: `${(minsList[idx] / totalM) * 100}%` }}
                                      title={`${st.phase} (${st.minutes})`}
                                      className={`flex items-center justify-center px-1 text-[11px] font-black text-white border-r border-white/30 last:border-r-0 ${model.colors[idx % model.colors.length]}`}
                                    >
                                      <span className="whitespace-nowrap">
                                        {tx(`${minsList[idx]}分`, `${minsList[idx]}m`, `${minsList[idx]}m`, `${minsList[idx]}分`)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                                <div className="mt-3.5 space-y-2">
                                  {model.steps.map((step, i) => (
                                    <div key={i} className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs ${model.softBg}`}>
                                      <span className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold text-white ${model.colors[i % model.colors.length]}`}>
                                        {step.minutes}
                                      </span>
                                      <div>
                                        <div className="font-extrabold text-[#0F172A]">{step.phase}</div>
                                        <div className="mt-0.5 text-[#475569]">{step.desc}</div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 视图 B：48 课实训目录 */}
                {libraryView === 'units' && (
                  <div className="grid h-full gap-5 lg:grid-cols-12">
                    <div className="flex flex-col gap-4 min-w-0 lg:col-span-8">
                      {/* 搜索与多维筛选胶囊栏（W08） */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-[190px] flex-1 max-w-[260px]">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#616E7C]" />
                          <input
                            value={filters.search}
                            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                            placeholder={tx('搜索单元或编号…', 'Pesquisar unidade ou código…', 'Search unit or ID…', '搜尋單元或編號…')}
                            className="w-full rounded-full border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-7 pl-9 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                          />
                          {filters.search && (
                            <button
                              type="button"
                              onClick={() => setFilters((f) => ({ ...f, search: '' }))}
                              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#616E7C] hover:text-[#0F172A] cursor-pointer"
                              aria-label={tx('清除搜索', 'Limpar pesquisa', 'Clear search', '清除搜尋')}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <Select
                          value={filters.level}
                          onValueChange={(next) => setFilters((f) => ({ ...f, level: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">{tx('难度档 全部', 'Nível: Todos', 'Level: All', '難度檔 全部')}</SelectItem>
                            <SelectItem value="1">
                              {tx(`${tLevel(1).title}（${tLevel(1).grades}）`, `${tLevel(1).title} (${tLevel(1).grades})`, `${tLevel(1).title} (${tLevel(1).grades})`, `${tLevel(1).title}（${tLevel(1).grades}）`)}
                            </SelectItem>
                            <SelectItem value="2">
                              {tx(`${tLevel(2).title}（${tLevel(2).grades}）`, `${tLevel(2).title} (${tLevel(2).grades})`, `${tLevel(2).title} (${tLevel(2).grades})`, `${tLevel(2).title}（${tLevel(2).grades}）`)}
                            </SelectItem>
                            <SelectItem value="3">
                              {tx(`${tLevel(3).title}（${tLevel(3).grades}）`, `${tLevel(3).title} (${tLevel(3).grades})`, `${tLevel(3).title} (${tLevel(3).grades})`, `${tLevel(3).title}（${tLevel(3).grades}）`)}
                            </SelectItem>
                            <SelectItem value="4">
                              {tx(`${tLevel(4).title}（${tLevel(4).grades}）`, `${tLevel(4).title} (${tLevel(4).grades})`, `${tLevel(4).title} (${tLevel(4).grades})`, `${tLevel(4).title}（${tLevel(4).grades}）`)}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.scene}
                          onValueChange={(next) => setFilters((f) => ({ ...f, scene: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">{tx('场景 全部', 'Cenário: Todos', 'Scene: All', '場景 全部')}</SelectItem>
                            <SelectItem value="仓储分拣">{tScene('SCN-WAREHOUSE-01', '仓储分拣')}</SelectItem>
                            <SelectItem value="家庭客厅">{tScene('SCN-LIVING-01', '家庭客厅')}</SelectItem>
                            <SelectItem value="小区巡检">{tScene('SCN-XIAOQU-01', '小区巡检')}</SelectItem>
                            <SelectItem value="校园巡检">{tScene('SCN-CAMPUS-01', '校园巡检')}</SelectItem>
                            <SelectItem value="公园巡检">
                              {tScene('SCN-PARK-01', '公园巡检')}
                              {tx('（扩展包）', ' (Expansão)', ' (Add-on)', '（擴充包）')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.robot}
                          onValueChange={(next) => setFilters((f) => ({ ...f, robot: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">{tx('机型 全部', 'Robô: Todos', 'Robot: All', '機型 全部')}</SelectItem>
                            <SelectItem value="QUAD-GO2">{tRobot('QUAD-GO2').name} (Go2)</SelectItem>
                            <SelectItem value="ARM-SO101">{tRobot('ARM-SO101').name} (SO-101)</SelectItem>
                            <SelectItem value="BIPED-MICRODUCK">{tRobot('BIPED-MICRODUCK').name}</SelectItem>
                            <SelectItem value="WHEEL-FHL">{tRobot('WHEEL-FHL').name}</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.domain}
                          onValueChange={(next) => setFilters((f) => ({ ...f, domain: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">{tx('方向 全部', 'Área: Todas', 'Domain: All', '方向 全部')}</SelectItem>
                            <SelectItem value="物业服务">{tDomain('物业服务')}</SelectItem>
                            <SelectItem value="智慧校园">{tDomain('智慧校园')}</SelectItem>
                            <SelectItem value="智能物流">{tDomain('智能物流')}</SelectItem>
                            <SelectItem value="家庭服务">{tDomain('家庭服务')}</SelectItem>
                            <SelectItem value="生态环保">{tDomain('生态环保')}</SelectItem>
                            <SelectItem value="互动陪伴">{tDomain('互动陪伴')}</SelectItem>
                          </SelectContent>
                        </Select>
                        <button
                          type="button"
                          onClick={() => setOnlyUnlocked((v) => !v)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                            onlyUnlocked
                              ? 'border-[#0E3386] bg-[#0E3386] text-white'
                              : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#EFF3F8]'
                          }`}
                        >
                          {tx('只看已开通', 'Só desbloqueados', 'Unlocked only', '只看已開通')}
                        </button>
                        <span className="ml-auto text-xs font-semibold text-[#475569]">
                          {tx(
                            `显示 ${visibleCatalogUnits.length} / ${catalogUnits.length} 个（已开通 ${unlockedCount}）`,
                            `A mostrar ${visibleCatalogUnits.length} / ${catalogUnits.length} (${unlockedCount} ativos)`,
                            `Showing ${visibleCatalogUnits.length} / ${catalogUnits.length} (${unlockedCount} unlocked)`,
                            `顯示 ${visibleCatalogUnits.length} / ${catalogUnits.length} 個（已開通 ${unlockedCount}）`,
                          )}
                        </span>
                      </div>

                      {/* 单元卡片网格 */}
                      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(258px,1fr))]">
                        {visibleCatalogUnits.map((u, uIdx) => {
                          const selected = selectedCatalogUnit?.unit_id === u.unit_id;
                          const bot = tRobot(u.model_id);
                          return (
                            <button
                              key={u.unit_id}
                              type="button"
                              onClick={() => setSelectedUnitId(u.unit_id)}
                              className={`${uIdx >= 6 ? 'yq-defer-card ' : ''}group flex flex-col rounded-2xl border p-3 text-left transition duration-150 cursor-pointer ${
                                selected
                                  ? 'border-[#0E3386] bg-[#EAEFFA]/40 shadow-[0_8px_20px_-10px_rgba(14,51,134,0.3)] ring-2 ring-[#0E3386]/20'
                                  : u.authorized
                                    ? 'border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:-translate-y-0.5 hover:border-[#0E3386]/55 hover:shadow-[0_8px_20px_-12px_rgba(15,23,42,0.18)]'
                                    : 'border-[#E2E8F0] bg-[#F8FAFC] opacity-85'
                              }`}
                            >
                              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-[#F1F5FA]">
                                <img
                                  src={getCourseCoverArt(u.scene_id, u.model_id)}
                                  alt={tUnit(u.unit_id, u.title)}
                                  width={896}
                                  height={504}
                                  loading="lazy"
                                  decoding="async"
                                  className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                                    !u.authorized ? 'grayscale opacity-70' : ''
                                  }`}
                                />
                                <span className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-[#0F172A]/75 px-2 py-0.5 text-[10px] font-extrabold text-white backdrop-blur-xs">
                                  <span className="h-1.5 w-1.5 rounded-full bg-[#EA5B18]" />
                                  {bot.shortName}
                                </span>
                                {!u.authorized && (
                                  <span className="pointer-events-none absolute top-1.5 right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A]/75 text-white backdrop-blur-xs">
                                    <Lock className="h-3.5 w-3.5" />
                                  </span>
                                )}
                              </div>
                              <div className="mt-2.5 flex items-center justify-between gap-1">
                                <span className={`truncate text-base font-extrabold ${u.authorized ? 'text-[#0F172A]' : 'text-[#616E7C]'}`}>
                                  {tUnit(u.unit_id, u.title)}
                                </span>
                                {!u.authorized && <Lock className="h-4 w-4 shrink-0 text-[#94A3B8]" />}
                              </div>
                              <div className="mt-0.5 text-xs text-[#475569]">
                                {tScene(u.scene_id, u.scene_name)} · {bot.shortName}
                              </div>
                              {u.module_name && (
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0E3386]">
                                    {u.module_id ? tModule(u.module_id, u.module_name) : tDyn(u.module_name)}
                                  </span>
                                </div>
                              )}
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                                <StatusPill tone={u.authorized ? 'neutral' : 'orange'}>
                                  {tLevel(u.levels.default).title}
                                </StatusPill>
                                {u.authorized ? (
                                  <span className="text-xs text-[#475569]">
                                    {tx(`约 ${u.duration_min} 分钟`, `~${u.duration_min} min`, `~${u.duration_min} min`, `約 ${u.duration_min} 分鐘`)}
                                  </span>
                                ) : (
                                  <span className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                                    {u.pack_type === 'scene'
                                      ? tx('可另购 · 场景包', 'Adicional · Cenário', 'Add-on · Scene Pack', '可另購 · 場景包')
                                      : tx('可另购 · 机型包', 'Adicional · Robô', 'Add-on · Robot Pack', '可另購 · 機型包')}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 右侧单元详情栏（3 标签分栏 + 固定底栏操作按钮永不裁切） */}
                    <div className="min-w-0 lg:col-span-4">
                      {selectedCatalogUnit && (
                        <div className="sticky top-0 flex max-h-[calc(100vh-195px)] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC]">
                          {/* 固定头部：编号、维度、标题 + 3 迷你标签 */}
                          <div className="shrink-0 border-b border-[#E2E8F0] bg-white px-4 pt-4 pb-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono text-[#64748B]">{selectedCatalogUnit.unit_id}</span>
                              {selectedCatalogUnit.module_name && (
                                <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                                  {selectedCatalogUnit.module_id
                                    ? tModule(selectedCatalogUnit.module_id, selectedCatalogUnit.module_name)
                                    : tDyn(selectedCatalogUnit.module_name)}
                                </span>
                              )}
                            </div>
                            <h2 className="mt-1 truncate text-lg font-black text-[#0F172A]">
                              {tUnit(selectedCatalogUnit.unit_id, selectedCatalogUnit.title)}
                            </h2>
                            {selectedCatalogUnit.lesson && (
                              <div className="mt-2.5">
                                <RubberSegment
                                  aria-label={tx('单元详情切换', 'Separadores da unidade', 'Unit detail tabs', '單元詳情切換')}
                                  value={detailTab}
                                  onChange={(v) => setDetailTab(v as 'overview' | 'lesson' | 'pacing')}
                                  items={[
                                    { value: 'overview', label: tx('概览课标', 'Resumo', 'Overview', '概覽課標') },
                                    { value: 'lesson', label: tx('情境原理', 'Conceitos', 'Concepts', '情境原理') },
                                    { value: 'pacing', label: tx('45分节拍', 'Ritmo 45m', '45m Pacing', '45分節拍') },
                                  ]}
                                  size="sm"
                                  radius={10}
                                  inset={3}
                                  equalSlots
                                  trackColor="#F1F5F9"
                                  thumbColor="#0E3386"
                                  textColor="#475569"
                                  activeTextColor="#FFFFFF"
                                  className="w-full"
                                />
                              </div>
                            )}
                          </div>

                          {/* 可滚动内容区 */}
                          <div className="flex-1 space-y-3 overflow-y-auto p-4">
                            {(!selectedCatalogUnit.lesson || detailTab === 'overview') && (
                              <>
                                <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
                                  <CourseHeroVisual
                                    sceneId={selectedCatalogUnit.scene_id}
                                    modelId={selectedCatalogUnit.model_id}
                                    anchors={selectedCatalogUnit.anchors}
                                    locked={!selectedCatalogUnit.authorized}
                                    showModeToggle={true}
                                    defaultMode="art"
                                    aspectClass="aspect-[16/9]"
                                    badgeText={`${tScene(selectedCatalogUnit.scene_id, selectedCatalogUnit.scene_name)} · ${tRobot(selectedCatalogUnit.model_id).shortName}`}
                                  />
                                </div>
                                <dl className="space-y-1.5 text-xs">
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">{tx('目标', 'Objetivo', 'Goal', '目標')}</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">{tDyn(selectedCatalogUnit.summary)}</dd>
                                  </div>
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">{tx('机型', 'Robô', 'Robot', '機型')}</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">{tRobot(selectedCatalogUnit.model_id).name}</dd>
                                  </div>
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">{tx('难度档', 'Nível', 'Level', '難度檔')}</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">
                                      {tLevel(selectedCatalogUnit.levels.default).title}
                                      {tx(
                                        `（${selectedCatalogUnit.grades}）`,
                                        ` (${tDyn(selectedCatalogUnit.grades)})`,
                                        ` (${tDyn(selectedCatalogUnit.grades)})`,
                                        `（${tDyn(selectedCatalogUnit.grades)}）`,
                                      )}
                                    </dd>
                                  </div>
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">{tx('课时 / 课程包', 'Duração / Pacote', 'Duration / Pack', '課時 / 課程包')}</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">
                                      {tx(`约 ${selectedCatalogUnit.duration_min} 分钟`, `~${selectedCatalogUnit.duration_min} min`, `~${selectedCatalogUnit.duration_min} min`, `約 ${selectedCatalogUnit.duration_min} 分鐘`)} · {tPack(selectedCatalogUnit.pack_id, selectedCatalogUnit.pack_name)}
                                    </dd>
                                  </div>
                                </dl>
                                {selectedCatalogUnit.gd_2plus1_grade && (
                                  <div className="rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-2.5 text-xs">
                                    <div className="font-bold text-[#0E3386]">
                                      {tx('新课标 & 广东“2+1”方案对标', 'Alinhamento Curricular', 'Curriculum Standards Alignment', '新課標 & 廣東「2+1」方案對標')}
                                    </div>
                                    <div className="mt-1 font-semibold text-[#0F172A]">{tDyn(selectedCatalogUnit.gd_2plus1_grade)}</div>
                                    {selectedCatalogUnit.curriculum_standards?.slice(0, 2).map((s, i) => (
                                      <div key={i} className="mt-0.5 text-[#475569]">· {tDyn(s)}</div>
                                    ))}
                                  </div>
                                )}
                                {selectedCatalogUnit.competition_tags && selectedCatalogUnit.competition_tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {selectedCatalogUnit.competition_tags.map((tag, i) => (
                                      <span key={i} className="inline-flex items-center gap-1 rounded-full bg-[#FFF3EC] px-2.5 py-0.5 text-[11px] font-bold text-[#9A3412] ring-1 ring-[#F4C4AC]">
                                        <Award className="h-3 w-3 shrink-0 text-[#EA5B18]" />
                                        {tDyn(tag)}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'lesson' && (
                              <div className="space-y-3 text-xs">
                                {/* 4 格绘本闭环预览条 */}
                                <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5">
                                  <div className="mb-2 flex items-center justify-between gap-2">
                                    <span className="font-extrabold text-[#0E3386]">
                                      {tx('看 · 想 · 动 · 再看 绘本流程', 'Fluxo Visual: Ver · Pensar · Agir · Rever', 'Visual 4-Step Loop', '看 · 想 · 動 · 再看 繪本流程')}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-4 gap-1.5">
                                    {(
                                      [
                                        { id: 'see', label: tx('1 看', '1 Ver', '1 See', '1 看'), tip: tDyn(selectedCatalogUnit.lesson.loop_breakdown.see), badgeCls: 'bg-[#2563EB] text-white' },
                                        { id: 'think', label: tx('2 想', '2 Pensar', '2 Think', '2 想'), tip: tDyn(selectedCatalogUnit.lesson.loop_breakdown.think), badgeCls: 'bg-[#7C3AED] text-white' },
                                        { id: 'act', label: tx('3 动', '3 Agir', '3 Act', '3 動'), tip: tDyn(selectedCatalogUnit.lesson.loop_breakdown.act), badgeCls: 'bg-[#EA5B18] text-white' },
                                        { id: 'feedback', label: tx('4 再看', '4 Rever', '4 Review', '4 再看'), tip: tDyn(selectedCatalogUnit.lesson.loop_breakdown.feedback), badgeCls: 'bg-[#16A34A] text-white' },
                                      ] as const
                                    ).map((step) => (
                                      <div
                                        key={step.id}
                                        title={step.tip}
                                        className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]"
                                      >
                                        <div className="aspect-[16/9] w-full overflow-hidden">
                                          <img
                                            src={LOOP_STEP_ART[step.id]}
                                            alt={step.label}
                                            width={896}
                                            height={504}
                                            loading="lazy"
                                            decoding="async"
                                            className="h-full w-full object-cover"
                                          />
                                        </div>
                                        <div className="px-1 py-1 text-center">
                                          <span className={`inline-block rounded-full px-1.5 py-0.5 text-[9.5px] font-black ${step.badgeCls}`}>
                                            {step.label}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-extrabold text-[#0E3386]">
                                      {tx('情境导入', 'Contextualização', 'Scenario Hook', '情境匯入')}
                                    </span>
                                    <span className="rounded bg-[#E9F5EE] px-2 py-0.5 text-[10.5px] font-bold text-[#1D5C3B]">
                                      {tx('徽章：', 'Medalha: ', 'Badge: ', '徽章：')}
                                      {tDyn(selectedCatalogUnit.lesson.badge.name)}
                                    </span>
                                  </div>
                                  <div className="mt-1 text-sm font-black text-[#0F172A]">{tDyn(selectedCatalogUnit.lesson.story.title)}</div>
                                  <p className="mt-1 leading-relaxed text-[#334155]">{tDyn(selectedCatalogUnit.lesson.story.scene_hook)}</p>
                                  <p className="mt-1.5 rounded-lg bg-[#FFF3EC] px-2.5 py-1.5 font-bold text-[#9A3412]">
                                    {tx('提问：', 'Questão: ', 'Question: ', '提問：')}
                                    {tDyn(selectedCatalogUnit.lesson.story.question)}
                                  </p>
                                </div>
                                <div className="space-y-2">
                                  <div className="font-extrabold text-[#475569]">
                                    {tx('核心原理要点', 'Conceitos-Chave', 'Key Concepts', '核心原理要點')}
                                  </div>
                                  {selectedCatalogUnit.lesson.concepts.map((c, idx) => (
                                    <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                      <div className="font-black text-[#0F172A]">{tDyn(c.title)}</div>
                                      <p className="mt-1 leading-relaxed text-[#334155]">{tDyn(c.explain)}</p>
                                      {c.subject_link && (
                                        <div className="mt-1 text-[11px] font-bold text-[#0E3386]">{tDyn(c.subject_link)}</div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'pacing' && (
                              <div className="space-y-2 text-xs">
                                {selectedCatalogUnit.lesson.classroom_pacing.map((st, idx) => (
                                  <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-black text-[#0F172A]">{idx + 1}. {tDyn(st.phase)}</span>
                                      <span className="rounded bg-[#EAEFFA] px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E3386]">
                                        {formatMinutes(st.minutes, locale, tDyn)}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 text-[#334155]">
                                      <span className="font-bold text-[#0E3386]">{tx('教师：', 'Professor: ', 'Teacher: ', '教師：')}</span>
                                      {tDyn(st.teacher_action)}
                                    </div>
                                    <div className="mt-0.5 text-[#475569]">
                                      <span className="font-bold text-[#236B46]">{tx('学生：', 'Aluno: ', 'Student: ', '學生：')}</span>
                                      {tDyn(st.student_action)}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 固定底栏：最常用操作按钮永驻可见，绝不掉出折叠线 */}
                          <div className="shrink-0 border-t border-[#E2E8F0] bg-white p-3.5">
                            {selectedCatalogUnit.authorized ? (
                              <div className="space-y-2">
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const uTitle = tUnit(selectedCatalogUnit.unit_id, selectedCatalogUnit.title);
                                      setDocModal({
                                        title: tx(`教案 · ${uTitle}`, `Guia · ${uTitle}`, `Teacher Guide · ${uTitle}`, `教案 · ${uTitle}`),
                                        content: tDyn(selectedCatalogUnit.teacher_guide_md ?? ''),
                                      });
                                    }}
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <BookOpen className="h-3.5 w-3.5 text-[#0E3386]" />
                                    {tx('完整教案', 'Guia', 'Guide', '完整教案')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (selectedCatalogUnit.lesson) {
                                        setLectureModal({
                                          unit: selectedCatalogUnit,
                                          slideIndex: 0,
                                          revealedPredict: false,
                                          revealedQuiz: {},
                                          spotlightLoop: null,
                                          classPickedPredict: null,
                                        });
                                      } else {
                                        const uTitle = tUnit(selectedCatalogUnit.unit_id, selectedCatalogUnit.title);
                                        setDocModal({
                                          title: tx(`课件提纲 · ${uTitle}`, `Resumo Slides · ${uTitle}`, `Slide Outline · ${uTitle}`, `課件提綱 · ${uTitle}`),
                                          content: (selectedCatalogUnit.slide_outline ?? [])
                                            .map((s, i) =>
                                              tx(
                                                `第 ${i + 1} 页：${s}`,
                                                `Diapositivo ${i + 1}: ${tDyn(s)}`,
                                                `Slide ${i + 1}: ${tDyn(s)}`,
                                                `第 ${i + 1} 頁：${tDyn(s)}`,
                                              ),
                                            )
                                            .join('\n\n'),
                                        });
                                      }
                                    }}
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                  >
                                    <Presentation className="h-3.5 w-3.5 text-[#EA5B18]" />
                                    {tx('授课课件', 'Slides', 'Slides', '授課課件')}
                                  </button>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => void openStudentPreview(selectedCatalogUnit.unit_id)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <Eye className="h-4 w-4" />
                                    {tx('预览运行', 'Pré-visualizar', 'Preview', '預覽執行')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => addUnitToPrep(selectedCatalogUnit)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#EA5B18] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                                  >
                                    <Plus className="h-4 w-4" />
                                    {tx('加入备课', 'Adicionar', 'Add to Prep', '加入備課')}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] p-3 text-xs leading-relaxed text-[#9A3412]">
                                <div className="font-bold">
                                  {tx('扩展课程包 · 尚未开通', 'Pacote Adicional · Bloqueado', 'Add-on Course Pack · Locked', '擴充課程包 · 尚未開通')}
                                </div>
                                <p className="mt-0.5">
                                  {tx(
                                    `开通「${tPack(selectedCatalogUnit.pack_id, selectedCatalogUnit.pack_name)}」后导入新授权即可解锁。`,
                                    `Ativa "${tPack(selectedCatalogUnit.pack_id, selectedCatalogUnit.pack_name)}" e importa a nova licença para desbloquear.`,
                                    `Activate "${tPack(selectedCatalogUnit.pack_id, selectedCatalogUnit.pack_name)}" and import your updated license to unlock.`,
                                    `開通「${tPack(selectedCatalogUnit.pack_id, selectedCatalogUnit.pack_name)}」後匯入新授權即可解鎖。`,
                                  )}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
    </>
  );
};
