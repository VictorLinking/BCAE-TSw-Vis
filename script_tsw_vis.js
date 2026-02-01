const NUMBERS = [1,2,3,4,6,7,8,9];

/*
 * Bateria Computadorizada para Avaliação Executiva - Task-Switching Visual (TSw-Vis)
 * Versão web (HTML/JS) para rodar em navegador.
 *
 * Mantém: mesmo estilo de saves (summary + trials CSV), mesma inicialização/finalização,
 * mesmo layout (mesma "cena" 680x680), mudando apenas o tema (AZUL -> VERMELHO) e o tipo de tarefa.
 *
 * Regras solicitadas (iguais ao teste-base):
 * 1) Depois de 4 erros no treino, passa-se à etapa principal.
 * 2) Se houver erro no treino, as instruções textuais são retransmitidas.
 * 3) Depois do treino, mostre novamente as instruções textuais, antes de começar a etapa principal.
 *
 * Tarefa:
 * - Em cada tentativa aparece um NÚMERO (1–9) e uma PERGUNTA (cue):
 *   a) "PAR ou ÍMPAR?"
 *   b) "MAIOR que 5?"
 * - A pessoa responde clicando em botões na tela (somente mouse/touch).
 */

// ----------------------------
// Configurações gerais
// ----------------------------
const RANDOM_SEED = 271828;

// Parâmetros temporais (ms) — mantidos do teste-base
const TSW_STIM_MS = 1500;
const TSW_RESP_WINDOW_MS = 1500;
const TSW_ITI_MS = 600;

// Principal
const TSW_N_TRIALS = 48;

// Treino
const TRAIN_N_TRIALS = 10;
const TRAIN_MAX_ERRORS = 4;

// OSF
let OSF_NODE_ID = '';
let OSF_TOKEN = '';

// Estado global
const summary = {};
const trials_log = [];

// ----------------------------
// Determinismo
// ----------------------------
if (typeof window.seedrandom === 'function') {
  window.seedrandom(RANDOM_SEED.toString(), { global: true });
} else {
  let _seed = RANDOM_SEED % 2147483647;
  if (_seed <= 0) _seed += 2147483646;
  Math.random = function () {
    _seed = (_seed * 16807) % 2147483647;
    return (_seed - 1) / 2147483646;
  };
}

// ----------------------------
// Utilidades
// ----------------------------
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function timestamp() {
  const d = new Date();
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  return (
    d.getFullYear().toString() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '_' +
    pad(d.getHours()) +
    pad(d.getMinutes())
  );
}

function mean(arr) {
  if (!arr || arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr) {
  if (!arr || arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function clamp(x, a, b) {
  return Math.max(a, Math.min(b, x));
}

// ----------------------------
// Geração determinística de sequência (tarefas + números)
// ----------------------------
const TASKS = {
  PARIDADE: 'PARIDADE', // "PAR ou ÍMPAR?"
  MAGNITUDE: 'MAGNITUDE', // "MAIOR que 5?"
};

// Tenta manter distribuição equilibrada e evitar séries longas demais.
// ----------------------------
// Sequências padronizadas (determinísticas)
// ----------------------------
// PRNG determinístico (Mulberry32) com seed fixa: garante que todos vejam a mesma sequência.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Números permitidos por tarefa
const NUMBERS_PARIDADE = [1,2,3,4,5,6,7,8,9];
const NUMBERS_MAGNITUDE = [1,2,3,4,6,7,8,9]; // remove 5 para a dica "MAIOR que 5?"

function genTaskSequence(n, rng) {
  // Começa com uma tarefa inicial determinística e decide alternância com p ~0.55 (também determinístico).
  const seq = [];
  const pSwitch = 0.55;
  let last = rng() < 0.5 ? TASKS.PARIDADE : TASKS.MAGNITUDE;
  for (let i = 0; i < n; i++) {
    let t = last;
    if (i > 0) {
      const doSwitch = rng() < pSwitch;
      t = doSwitch ? (last === TASKS.PARIDADE ? TASKS.MAGNITUDE : TASKS.PARIDADE) : last;
    }
    seq.push(t);
    last = t;
  }
  return seq;
}
function genNumberSequenceForTasks(tasks, rng) {
  // Para manter a tarefa válida, NÃO sorteia 5 quando a dica é "MAIOR que 5?"
  const nums = [];
  for (let i = 0; i < tasks.length; i++) {
    const pool = (tasks[i] === TASKS.MAGNITUDE) ? NUMBERS_MAGNITUDE : NUMBERS_PARIDADE;
    const idx = Math.floor(rng() * pool.length);
    nums.push(pool[idx]);
  }
  return nums;
}
const rng = mulberry32(0xC0FFEE); // seed fixa

const PRE = (() => {
  const TSW_train_tasks = genTaskSequence(TRAIN_N_TRIALS, rng);
  const TSW_train_nums = genNumberSequenceForTasks(TSW_train_tasks, rng);

  const TSW_main_tasks = genTaskSequence(TSW_N_TRIALS, rng);
  const TSW_main_nums = genNumberSequenceForTasks(TSW_main_tasks, rng);

  return { TSW_train_tasks, TSW_train_nums, TSW_main_tasks, TSW_main_nums };
})();

// ----------------------------
// DOM e UI
// ----------------------------
const display = document.getElementById('jspsych-target');
const statusFooter = document.getElementById('status-footer');

function setFooter(text) {
  if (statusFooter) statusFooter.textContent = text || '';
}

function clearDisplay() {
  display.innerHTML = '';
}

function renderCenter(node) {
  clearDisplay();
  const center = document.createElement('div');
  center.className = 'center';
  center.appendChild(node);
  display.appendChild(center);
}

async function showMessage(text, buttonLabel = 'Clique para continuar') {
  return new Promise((resolve) => {
    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = 'center';
    wrapper.style.gap = '14px';

    const msg = document.createElement('div');
    msg.className = 'msg';
    msg.textContent = text;

    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = buttonLabel;

    wrapper.appendChild(msg);
    wrapper.appendChild(btn);
    renderCenter(wrapper);

    btn.addEventListener('click', () => resolve());
  });
}

async function askCPF() {
  while (true) {
    clearDisplay();

    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = 'center';
    wrapper.style.gap = '14px';

    const msg = document.createElement('div');
    msg.className = 'msg';
    msg.textContent = 'Informe o CPF (11 dígitos, pontos/hífen opcionais):';

    const row = document.createElement('div');
    row.className = 'row';

    const field = document.createElement('div');
    field.className = 'field';

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'CPF';
    input.autocomplete = 'off';
    input.inputMode = 'numeric';

    field.appendChild(input);
    row.appendChild(field);

    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = 'OK';

    wrapper.appendChild(msg);
    wrapper.appendChild(row);
    wrapper.appendChild(btn);

    renderCenter(wrapper);
    input.focus();

    const res = await new Promise((resolve) => {
      btn.addEventListener('click', () => {
        const raw = input.value.trim();
        const digits = raw.replace(/\D/g, '');
        if (digits.length === 11) resolve({ raw, digits });
        else alert('CPF inválido. Informe 11 dígitos.');
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') btn.click();
      });
    });

    if (res) return res;
  }
}

async function askOSFConfig() {
  clearDisplay();

  const wrapper = document.createElement('div');
  wrapper.style.display = 'flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.alignItems = 'center';
  wrapper.style.gap = '14px';

  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.textContent =
    'Opcional: informe os dados do OSF para salvar automaticamente.\nSe não quiser, deixe em branco e clique em Continuar.';

  const row = document.createElement('div');
  row.className = 'row';

  const field1 = document.createElement('div');
  field1.className = 'field';
  const lab1 = document.createElement('label');
  lab1.textContent = 'OSF Node ID (component)';
  const in1 = document.createElement('input');
  in1.type = 'text';
  in1.placeholder = 'ex.: ab12c';
  field1.appendChild(lab1);
  field1.appendChild(in1);

  const field2 = document.createElement('div');
  field2.className = 'field';
  const lab2 = document.createElement('label');
  lab2.textContent = 'OSF Token (Personal Access Token)';
  const in2 = document.createElement('input');
  in2.type = 'password';
  in2.placeholder = 'cole o token aqui';
  field2.appendChild(lab2);
  field2.appendChild(in2);

  row.appendChild(field1);
  row.appendChild(field2);

  const btnRow = document.createElement('div');
  btnRow.style.display = 'flex';
  btnRow.style.gap = '12px';
  btnRow.style.flexWrap = 'wrap';
  btnRow.style.justifyContent = 'center';

  const cont = document.createElement('button');
  cont.className = 'btn';
  cont.textContent = 'Continuar';

  const skip = document.createElement('button');
  skip.className = 'btn secondary';
  skip.textContent = 'Pular';

  btnRow.appendChild(skip);
  btnRow.appendChild(cont);

  wrapper.appendChild(msg);
  wrapper.appendChild(row);
  wrapper.appendChild(btnRow);
  renderCenter(wrapper);

  await new Promise((resolve) => {
    function go() {
      OSF_NODE_ID = (in1.value || '').trim();
      OSF_TOKEN = (in2.value || '').trim();
      resolve();
    }
    cont.addEventListener('click', go);
    skip.addEventListener('click', () => {
      in1.value = '';
      in2.value = '';
      go();
    });
  });
}

// ----------------------------
// Salvamento (OSF + CSV)
// ----------------------------
async function uploadToOSF(fileName, content) {
  if (!OSF_NODE_ID || !OSF_TOKEN) {
    console.warn('OSF não configurado. Arquivo não será enviado:', fileName);
    return;
  }

  const url = `https://files.osf.io/v1/resources/${OSF_NODE_ID}/providers/osfstorage/?kind=file&name=${encodeURIComponent(
    fileName
  )}`;

  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${OSF_TOKEN}`,
        'Content-Type': 'text/csv',
      },
      body: content,
    });

    if (!response.ok) console.error('Erro ao enviar arquivo para OSF:', response.statusText);
    else console.log('Arquivo enviado ao OSF com sucesso:', fileName);
  } catch (err) {
    console.error('Erro ao enviar para OSF', err);
  }
}

function dictToCsv(dictList) {
  if (!dictList || dictList.length === 0) return '';
  const cols = Object.keys(dictList[0]);
  const lines = [cols.join(',')];

  for (const row of dictList) {
    const line = cols
      .map((c) => {
        const val = row[c] !== undefined && row[c] !== null ? row[c] : '';
        const str = String(val).replace(/"/g, '""');
        return '"' + str + '"';
      })
      .join(',');
    lines.push(line);
  }
  return lines.join('\n');
}

// ----------------------------
// Task-Switching Visual (TSw-Vis)
// ----------------------------
function createTswScene() {
  clearDisplay();

  const area = document.createElement('div');
  area.className = 'gng-area';

  const container = document.createElement('div');
  container.className = 'gng-container';

  const stim = document.createElement('div');
  stim.className = 'gng-stim';

  container.appendChild(stim);
  area.appendChild(container);
  display.appendChild(area);

  return { container, stim };
}

function cueText(task) {
  return task === TASKS.PARIDADE ? 'PAR ou ÍMPAR?' : 'MAIOR que 5?';
}

function optionsForTask(task) {
  if (task === TASKS.PARIDADE) {
    return [
      { label: 'PAR', value: 'PAR' },
      { label: 'ÍMPAR', value: 'IMPAR' },
    ];
  }
  return [
    { label: 'MAIOR', value: 'MAIOR', sub: '(6 a 9)' },
    { label: 'MENOR', value: 'LEQ5', sub: '(1 a 4)' },
  ];
}

function correctAnswer(task, num) {
  if (task === TASKS.PARIDADE) return num % 2 === 0 ? 'PAR' : 'IMPAR';
  return num > 5 ? 'MAIOR' : 'LEQ5';
}

// Heurística de "impulsividade" (padrão):
// - resposta muito rápida (< 250 ms) E incorreta => "erro por impulso"
const IMPULSIVE_RT_S = 0.25;

async function runTswTrial(task, num) {
  // Retorna: { responded, rt, choice, correct, omissao, impulsivo }
  const { container, stim } = createTswScene();

  const cue = document.createElement('div');
  cue.className = 'tsw-cue';
  cue.textContent = cueText(task);

  const number = document.createElement('div');
  number.className = 'tsw-number';
  number.textContent = String(num);

  const btnRow = document.createElement('div');
  btnRow.className = 'tsw-btnrow';

  const opts = optionsForTask(task);

  const btnA = document.createElement('button');
  btnA.type = 'button';
  btnA.className = 'btn tsw-btn';

  const btnB = document.createElement('button');
  btnB.type = 'button';
  btnB.className = 'btn tsw-btn';

  function setBtn(btn, opt) {
    btn.innerHTML = '';
    const main = document.createElement('div');
    main.textContent = opt.label;
    btn.appendChild(main);
    if (opt.sub) {
      const sub = document.createElement('span');
      sub.className = 'tsw-sub';
      sub.textContent = opt.sub;
      btn.appendChild(sub);
    }
  }

  setBtn(btnA, opts[0]);
  setBtn(btnB, opts[1]);

  btnRow.appendChild(btnA);
  btnRow.appendChild(btnB);

  stim.appendChild(cue);
  stim.appendChild(number);
  stim.appendChild(btnRow);

  let responded = false;
  let rt = null;
  let choice = '';

  const onset = performance.now();

  function registerResponse(val) {
    if (responded) return;
    responded = true;
    choice = val;
    rt = (performance.now() - onset) / 1000.0;
    container.style.outline = '3px solid rgba(255,74,74,.55)';
    setTimeout(() => (container.style.outline = ''), 120);
  }

  const handlerA = (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    registerResponse(opts[0].value);
  };
  const handlerB = (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    registerResponse(opts[1].value);
  };

  // SOMENTE clique/toque
  btnA.addEventListener('pointerdown', handlerA, { passive: false });
  btnB.addEventListener('pointerdown', handlerB, { passive: false });

  // Mesma temporização do teste-base
  await sleep(TSW_STIM_MS);
  const remaining = Math.max(0, TSW_RESP_WINDOW_MS - TSW_STIM_MS);
  if (remaining > 0) await sleep(remaining);

  // Fecha a janela
  btnA.disabled = true;
  btnB.disabled = true;
  btnA.style.filter = 'grayscale(1)';
  btnB.style.filter = 'grayscale(1)';
  btnA.style.opacity = '0.55';
  btnB.style.opacity = '0.55';

  btnA.removeEventListener('pointerdown', handlerA, { passive: false });
  btnB.removeEventListener('pointerdown', handlerB, { passive: false });

  // ITI: marcador neutro
  stim.innerHTML = '<span style="color: rgba(255,255,255,.45); font-size: 44px; line-height: 1">+</span>';
  await sleep(TSW_ITI_MS);

  const expected = correctAnswer(task, num);
  const correct = responded && choice === expected;
  const omissao = responded ? 0 : 1;
  const impulsivo = responded && !correct && rt !== null && rt < IMPULSIVE_RT_S ? 1 : 0;

  return { responded, rt, choice, expected, correct, omissao, impulsivo };
}

function buildInstructionText() {
  // Texto EXATAMENTE conforme pedido, com quebras para ficar atrativo/legível.
  return [
    'Você verá alguns números e uma pergunta.',
    '',
    'A pergunta será:',
    '• "PAR ou ÍMPAR?"',
    'ou então',
    '• "MAIOR que 5?"',
    '',
    'Clique nos botões que respondem a pergunta.',
    '',
    'Entendeu? Vamos fazer um treino.'
  ].join('\n');
}

function buildMainReminderText() {
  return [
    'Task-Switching Visual - TSw-Vis',
    '',
    'Lembrete:',
    '• Se a pergunta for "PAR ou ÍMPAR?", clique em PAR ou ÍMPAR.',
    '• Se a pergunta for "MAIOR que 5?", clique em MAIOR (6 a 9) ou MENOR (1 a 4).',
    '',
    'Agora é a parte principal.'
  ].join('\n');
}

async function runTsw() {
  await showMessage(buildInstructionText());

  // -------- Treino --------
  let trainErrors = 0;

  let prevTask = null;
  let currentRunLen = 0;

  for (let i = 0; i < TRAIN_N_TRIALS; i++) {
    const task = PRE.TSW_train_tasks[i];
    const num = PRE.TSW_train_nums[i];

    const isSwitch = prevTask !== null && task !== prevTask ? 1 : 0;
    currentRunLen = prevTask === null ? 1 : task === prevTask ? currentRunLen + 1 : 1;

    setFooter(`Treino • ${i + 1}/${TRAIN_N_TRIALS}`);
    const res = await runTswTrial(task, num);

    trials_log.push({
      Teste: 'TSw-Vis',
      Fase: 'Treino',
      Trial: i + 1,
      Tarefa: task,
      Pergunta: cueText(task),
      Numero: num,
      Switch: isSwitch,
      RunLen: currentRunLen,
      Respondeu: res.responded ? 1 : 0,
      TR: res.rt !== null ? res.rt : '',
      Resposta: res.choice,
      Esperado: res.expected,
      Acerto: res.correct ? 1 : 0,
      Omissao: res.omissao,
      Impulsivo: res.impulsivo,
    });

    if (!res.correct) {
      trainErrors++;
      await showMessage('Vamos revisar as instruções do treino.');
      await showMessage(buildInstructionText());
      if (trainErrors >= TRAIN_MAX_ERRORS) {
        await showMessage('Seguiremos para a etapa principal.');
        break;
      }
    }

    prevTask = task;
  }

  // Depois do treino, exibe novamente as instruções antes da etapa principal
  setFooter('');
  await showMessage(buildMainReminderText());

  // -------- Principal --------
  let nCorrect = 0;
  let nErrors = 0;
  let nOmissions = 0;
  let nImpulsive = 0;

  let prev = null;
  let runLen = 0;
  let runCount = 0;
  let maxRunLen = 0;
  let runLenSum = 0;

  // RTs de acertos
  const rtCorrectAll = [];
  const rtCorrectSwitch = [];
  const rtCorrectRepeat = [];

  // Acurácia por condição
  let nSwitch = 0, nRepeat = 0;
  let nCorrectSwitch = 0, nCorrectRepeat = 0;

  for (let i = 0; i < TSW_N_TRIALS; i++) {
    const task = PRE.TSW_main_tasks[i];
    const num = PRE.TSW_main_nums[i];

    const isSwitch = prev !== null && task !== prev ? 1 : 0;
    if (prev === null) {
      runLen = 1;
      runCount = 1;
    } else if (task === prev) {
      runLen += 1;
    } else {
      // fecha a run anterior
      runLenSum += runLen;
      maxRunLen = Math.max(maxRunLen, runLen);
      runCount += 1;
      runLen = 1;
    }

    setFooter(`Principal • ${i + 1}/${TSW_N_TRIALS}`);
    const res = await runTswTrial(task, num);

    const correct = res.correct ? 1 : 0;
    const error = res.responded && !res.correct ? 1 : 0;

    nCorrect += correct;
    nErrors += error;
    nOmissions += res.omissao;
    nImpulsive += res.impulsivo;

    if (isSwitch) {
      nSwitch += 1;
      nCorrectSwitch += correct;
      if (res.correct && res.rt !== null) rtCorrectSwitch.push(res.rt);
    } else {
      nRepeat += 1;
      nCorrectRepeat += correct;
      if (res.correct && res.rt !== null) rtCorrectRepeat.push(res.rt);
    }
    if (res.correct && res.rt !== null) rtCorrectAll.push(res.rt);

    trials_log.push({
      Teste: 'TSw-Vis',
      Fase: 'Principal',
      Trial: i + 1,
      Tarefa: task,
      Pergunta: cueText(task),
      Numero: num,
      Switch: isSwitch,
      RunLen: runLen,
      Respondeu: res.responded ? 1 : 0,
      TR: res.rt !== null ? res.rt : '',
      Resposta: res.choice,
      Esperado: res.expected,
      Acerto: correct,
      Omissao: res.omissao,
      Impulsivo: res.impulsivo,
    });

    prev = task;
  }

  // Fecha última run
  runLenSum += runLen;
  maxRunLen = Math.max(maxRunLen, runLen);

  // Escores (flexibilidade cognitiva)
  const accAll = TSW_N_TRIALS > 0 ? nCorrect / TSW_N_TRIALS : 0;
  const accSwitch = nSwitch > 0 ? nCorrectSwitch / nSwitch : 0;
  const accRepeat = nRepeat > 0 ? nCorrectRepeat / nRepeat : 0;

  const rtMeanAll = mean(rtCorrectAll);
  const rtMedAll = median(rtCorrectAll);

  const rtMeanSwitch = mean(rtCorrectSwitch);
  const rtMeanRepeat = mean(rtCorrectRepeat);

  // Custo de mudança (Switch cost)
  const switchCostRT = rtMeanSwitch - rtMeanRepeat;         // >0: mais lento em switch
  const switchCostACC = accRepeat - accSwitch;              // >0: pior acurácia em switch

  // Séries continuadas (runs)
  const meanRunLen = runCount > 0 ? (runLenSum / runCount) : 0;

  // Escore total (estilo do teste-base): acertos - (impulsivos + omissões)
  const total = nCorrect - (nImpulsive + nOmissions);

  // Summary
  summary['TSw-Vis_Acertos'] = nCorrect;
  summary['TSw-Vis_Erros'] = nErrors;
  summary['TSw-Vis_Omissoes'] = nOmissions;
  summary['TSw-Vis_ErrosImpulsivos'] = nImpulsive;

  summary['TSw-Vis_Acuracia'] = accAll;
  summary['TSw-Vis_Acuracia_Switch'] = accSwitch;
  summary['TSw-Vis_Acuracia_Repeat'] = accRepeat;
  summary['TSw-Vis_CustoSwitch_Acuracia'] = switchCostACC;

  summary['TSw-Vis_TR_Medio_Acertos'] = rtMeanAll;
  summary['TSw-Vis_TR_Mediana_Acertos'] = rtMedAll;
  summary['TSw-Vis_TR_Medio_Switch_Acertos'] = rtMeanSwitch;
  summary['TSw-Vis_TR_Medio_Repeat_Acertos'] = rtMeanRepeat;
  summary['TSw-Vis_CustoSwitch_TR'] = switchCostRT;

  summary['TSw-Vis_N_Switch'] = nSwitch;
  summary['TSw-Vis_N_Repeat'] = nRepeat;
  summary['TSw-Vis_Run_Media'] = meanRunLen;
  summary['TSw-Vis_Run_Max'] = maxRunLen;

  summary['TSw-Vis_Total'] = total;

  setFooter('');
  await showMessage(
    `Fim do TSw-Vis\n\n` +
      `Acertos: ${nCorrect}\n` +
      `Erros: ${nErrors}\n` +
      `Omissões: ${nOmissions}\n` +
      `Erros impulsivos: ${nImpulsive}\n\n` +
      `Acurácia: ${(accAll * 100).toFixed(1)}%\n` +
      `Custo de mudança (TR): ${switchCostRT.toFixed(3)}s\n` +
      `Custo de mudança (Acurácia): ${(switchCostACC * 100).toFixed(1)} p.p.\n\n` +
      `TR médio (acertos): ${rtMeanAll.toFixed(3)}s\n` +
      `Total: ${total}`
  );
}

// ----------------------------
// Experimento completo (apenas TSw-Vis)
// ----------------------------
async function runExperiment() {
  setFooter('');
  await showMessage(
    'Bem-vindo à Bateria Computadorizada para Avaliação Executiva\n\nTask-Switching Visual (TSw-Vis).'
  );

  // CPF
  const cpfInfo = await askCPF();
  summary.CPF = cpfInfo.raw;
  summary.CPF_digits = cpfInfo.digits;

  // OSF (opcional)
  await askOSFConfig();

  await showMessage('Iniciando o teste.\n\nAtenção: use apenas o mouse/touch.');

  await runTsw();

  // Salvamento
  const ts = timestamp();
  const cpfDigits = summary.CPF_digits;
  const summaryFile = `TSw-Vis_${cpfDigits}_${ts}_summary.csv`;
  const trialsFile = `TSw-Vis_${cpfDigits}_${ts}_trials.csv`;

  const summaryCsv = dictToCsv([summary]);
  const trialsCsv = dictToCsv(trials_log);

  await uploadToOSF(summaryFile, summaryCsv);
  await uploadToOSF(trialsFile, trialsCsv);

  await showMessage(
    'Fim do Teste TSw-Vis. Obrigado por participar!\n\n' +
      `TSw-Vis_Total: ${summary['TSw-Vis_Total']}\n\n` +
      'Se o OSF estiver configurado, os CSVs foram enviados.\n' +
      'Caso contrário, você pode copiar os dados do console do navegador (F12).\n\n' +
      'Clique para encerrar.'
  );

  clearDisplay();
  setFooter('Encerrado');
}

window.addEventListener('load', () => {
  runExperiment();
});
