// Painel estático: conversa direto com a API do GitHub usando a chave de quem abriu.
// Todo texto vindo do GitHub ou das IAs entra como texto puro, nunca como HTML.
const MARCA = '<!-- central-ia:resposta -->';
const COLADA = '<!-- central-ia:colada -->';
const NOMES_STATUS = { fila: 'Na fila', executando: 'Executando', concluido: 'Concluído', falhou: 'Falhou', manual: 'Esperando você colar a resposta' };
const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');
const estado = { equipe: null, projetos: [], conversas: [], aberta: null, escolhaManual: false, assinatura: '' };
let api;

const el = (tag, props = {}, ...filhos) => {
  const no = Object.assign(document.createElement(tag), props);
  no.append(...filhos);
  return no;
};
const etiqueta = (issue, prefixo) => issue.labels.find((e) => e.name.startsWith(`${prefixo}:`))?.name.slice(prefixo.length + 1) || '';
const agenteDe = (issue) => estado.equipe.agentes.find((a) => a.id === etiqueta(issue, 'ia'));
const nomeProjeto = (issue) => estado.projetos.find((p) => p.id === etiqueta(issue, 'projeto'))?.nome || etiqueta(issue, 'projeto');
const quando = (data) => new Date(data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function apiGithub(repo, token) {
  return async (metodo, caminho, corpo) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${caminho}`, {
      method: metodo, cache: 'no-store', body: corpo && JSON.stringify(corpo),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    });
    if (r.status === 401) throw new Error('A chave foi recusada. Ela pode ter vencido.');
    if (r.status === 404 || r.status === 403) throw new Error('A chave não tem acesso a este repositório, ou falta uma permissão.');
    if (!r.ok) throw new Error(`O GitHub respondeu com erro ${r.status}.`);
    return r.json();
  };
}
async function lerConfig(nome) {
  const arquivo = await api('GET', `/contents/config/${nome}.json`);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(arquivo.content.replace(/\s/g, '')), (c) => c.charCodeAt(0))));
}

/** Sugere as IAs pelas palavras do comando; quem decide é a pessoa, antes de enviar. */
export function sugerir(texto, equipe) {
  const limpo = ` ${texto.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, ' ')} `;
  const achados = equipe.agentes.filter((a) => a.palavras.some((p) => limpo.includes(` ${p} `))).map((a) => a.id);
  if (achados.length > 1) return [equipe.coordenador]; // pedido de várias áreas: o coordenador divide
  return achados.length ? achados : [equipe.padrao];
}

function corpoSeguro(texto) {
  const corpo = el('div', { className: 'corpo' });
  texto.split(/```[^\n]*\n([\s\S]*?)```/).forEach((parte, i) => {
    if (i % 2) return corpo.append(el('pre', { textContent: parte }));
    parte.split(/(https:\/\/[^\s<>"')]+)/).forEach((t, j) => corpo.append(j % 2
      ? el('a', { href: t, textContent: t, target: '_blank', rel: 'noopener noreferrer' }) : t));
  });
  return corpo;
}

function mostrarLista() {
  const filtro = $('filtro').value;
  const itens = estado.conversas.filter((c) => !filtro || etiqueta(c, 'projeto') === filtro).map((c) => {
    const status = etiqueta(c, 'status');
    const b = el('button', { type: 'button', onclick: () => abrir(c.number) },
      el('strong', { textContent: c.title }),
      el('span', { className: status, textContent: `${agenteDe(c)?.nome || 'IA'} · ${NOMES_STATUS[status] || status}${status === 'fila' && naFrente(c).length ? `, ${naFrente(c).length} na frente` : ''}` }));
    b.setAttribute('aria-current', String(estado.aberta === c.number));
    return b;
  });
  $('lista').replaceChildren(...(itens.length ? itens : [el('p', { className: 'vazio', textContent: 'Nenhum comando ainda.' })]));
}

function mostrarInicio() {
  const equipe = el('dl');
  estado.equipe.agentes.forEach((a) => equipe.append(el('dt', { textContent: a.nome }), el('dd', { textContent: a.cargo + (a.modo === 'manual' ? ' (você cola a resposta)' : '') })));
  $('titulo').textContent = 'Novo comando';
  $('detalhe').textContent = '';
  $('mensagens').replaceChildren(el('div', { className: 'vazio' },
    el('p', { textContent: 'Escreva o que precisa. O painel sugere quem executa, e você pode trocar antes de enviar.' }), equipe));
}

function blocoManual(issue, agente) {
  const pedido = `${agente.papel}\n\n${issue.body}`;
  const copiar = el('button', { type: 'button', textContent: 'Copiar pedido', onclick: async () => {
    await navigator.clipboard.writeText(pedido); copiar.textContent = 'Copiado';
  } });
  return el('article', {}, el('p', { textContent: `Copie o pedido, envie no ${agente.nome} e cole a resposta abaixo para guardá-la no projeto.` }),
    el('div', { className: 'externa' }, copiar, el('a', { href: agente.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Abrir ${agente.nome}` })));
}

/** Lê a proposta do coordenador. Só aceita IAs da equipe; nada é enviado sem o toque no botão. */
function lerPlano(texto) {
  const bloco = texto.match(/```plano\s*\n([\s\S]*?)```/);
  if (!bloco) return [];
  try {
    return JSON.parse(bloco[1]).slice(0, 8).filter((t) => typeof t.comando === 'string' && t.comando.trim()
      && t.ia !== estado.equipe.coordenador && estado.equipe.agentes.some((a) => a.id === t.ia));
  } catch { return []; }
}
function blocoPlano(issue, tarefas, enviadas) {
  return el('article', { className: 'plano' }, el('p', { className: 'autor', textContent: 'Tarefas propostas. Cada uma só começa quando você enviar.' }),
    ...tarefas.map((t) => {
      const agente = estado.equipe.agentes.find((a) => a.id === t.ia);
      const jaFoi = enviadas.some((i) => i.body === t.comando.trim() && etiqueta(i, 'ia') === t.ia);
      const botao = el('button', { type: 'button', className: 'principal', disabled: jaFoi, textContent: jaFoi ? 'Enviada' : `Enviar ao ${agente.nome}` });
      botao.onclick = async () => {
        botao.disabled = true;
        const certo = await protegido(() => criarComando({ id: t.ia, texto: t.comando.trim(), projeto: etiqueta(issue, 'projeto'), maquina: etiqueta(issue, 'maquina'), origem: issue.number }));
        if (certo) { botao.textContent = 'Enviada'; await protegido(atualizar); } else botao.disabled = false;
      };
      return el('div', { className: 'tarefa' }, el('strong', { textContent: agente.nome }), corpoSeguro(t.comando), botao);
    }));
}
function criarComando({ id, texto, projeto, maquina, origem }) {
  const auto = estado.equipe.agentes.find((a) => a.id === id).modo === 'auto';
  const titulo = texto.split('\n')[0];
  return api('POST', '/issues', {
    title: titulo.length > 90 ? `${titulo.slice(0, 87)}...` : titulo, body: texto,
    labels: [`ia:${id}`, `projeto:${projeto}`, ...(auto ? ['modo:auto', `maquina:${maquina}`] : []), ...(origem ? [`origem:${origem}`] : []), `status:${auto ? 'fila' : 'manual'}`],
  });
}

/** Máquina desligada no meio do trabalho, ou fila vencida (o GitHub cancela após 24 horas). */
function parada(issue) {
  const minutos = (Date.now() - new Date(issue.updated_at || issue.created_at)) / 60000;
  const limite = { executando: 50, fila: 24 * 60 }[etiqueta(issue, 'status')];
  return Boolean(limite) && minutos > limite;
}
/** Cada máquina faz um comando por vez: conta os que chegaram antes deste. */
function naFrente(issue) {
  const chegada = (i) => i.updated_at || i.created_at;
  return estado.conversas.filter((i) => i.number !== issue.number && !parada(i) && etiqueta(i, 'maquina') === etiqueta(issue, 'maquina')
    && (etiqueta(i, 'status') === 'executando' || (etiqueta(i, 'status') === 'fila' && (chegada(i) < chegada(issue) || (chegada(i) === chegada(issue) && i.number < issue.number)))));
}
function textoFila(issue) {
  const frente = naFrente(issue);
  if (!frente.length) return 'É o próximo da fila. Começa quando a máquina estiver ligada e livre.';
  const agora = frente.find((i) => etiqueta(i, 'status') === 'executando');
  return `${frente.length} na frente nesta máquina, que faz um comando por vez.${agora ? ` Agora: ${agenteDe(agora)?.nome || 'IA'}, "${agora.title}".` : ''} Não precisa enviar de novo.`;
}
async function reenviar(issue) {
  const outras = issue.labels.map((e) => e.name).filter((n) => !n.startsWith('status:'));
  await api('PATCH', `/issues/${issue.number}`, { labels: [...outras, 'status:fila'] });
  await api('POST', `/issues/${issue.number}/comments`, { body: 'A execução anterior foi interrompida. Refaça o último pedido.' });
  await atualizar();
}

async function mostrarConversa() {
  const numero = estado.aberta;
  const issue = estado.conversas.find((c) => c.number === numero);
  if (!issue) return;
  const comentarios = [];
  for (let pagina = 1; ; pagina += 1) {
    const lote = await api('GET', `/issues/${numero}/comments?per_page=100&page=${pagina}`);
    comentarios.push(...lote);
    if (lote.length < 100) break;
  }
  const coordena = etiqueta(issue, 'ia') === estado.equipe.coordenador;
  const enviadas = coordena ? await api('GET', `/issues?labels=${encodeURIComponent(`origem:${numero}`)}&state=all&per_page=100`) : [];
  if (estado.aberta !== numero) return;
  const status = etiqueta(issue, 'status');
  const assinatura = JSON.stringify([numero, status, parada(issue), status === 'fila' && textoFila(issue), comentarios.map((c) => [c.id, c.updated_at]), enviadas.map((i) => [i.number, etiqueta(i, 'status')])]);
  if (assinatura === estado.assinatura) return; // não mexe na rolagem nem na seleção sem novidade
  estado.assinatura = assinatura;
  const agente = agenteDe(issue);
  $('titulo').textContent = issue.title;
  $('detalhe').textContent = [agente?.nome, nomeProjeto(issue), agente?.modo === 'auto' && estado.equipe.maquinas.find((m) => m.id === etiqueta(issue, 'maquina'))?.nome, NOMES_STATUS[status]].filter(Boolean).join(' · ');
  const fala = (texto, data) => {
    const daIa = texto.startsWith(MARCA) || texto.startsWith(COLADA);
    return el('article', { className: daIa ? 'ia' : 'dono' },
      el('p', { className: 'autor', textContent: `${daIa ? agente?.nome || 'IA' : 'Você'}, ${quando(data)}` }),
      corpoSeguro(texto.replace(MARCA, '').replace(COLADA, '').replace(/```plano[\s\S]*?```/, '').replace(/\s*\n---\n/g, '\n\n').trim()));
  };
  const nos = [fala(issue.body || issue.title, issue.created_at), ...comentarios.map((c) => fala(c.body, c.created_at))];
  const plano = coordena ? lerPlano(comentarios.findLast((c) => c.body.startsWith(MARCA))?.body || '') : [];
  if (plano.length && status === 'concluido') nos.push(blocoPlano(issue, plano, enviadas));
  if (enviadas.length && status === 'concluido') {
    const prontas = enviadas.filter((i) => etiqueta(i, 'status') === 'concluido').length;
    nos.push(el('p', { className: 'autor', textContent: `${prontas} de ${enviadas.length} tarefas enviadas estão concluídas. Para o Claude juntar tudo, responda "junte os resultados".` }));
  }
  if (status === 'manual' && agente) nos.push(blocoManual(issue, agente));
  if (parada(issue)) {
    nos.push(el('article', { className: 'plano' }, el('p', { textContent: 'Sem resposta há tempo demais. A máquina pode ter reiniciado ou estar desligada.' }),
      el('div', { className: 'externa' }, el('button', { type: 'button', id: 'reenviar', textContent: 'Enviar de novo', onclick: (e) => { e.target.disabled = true; protegido(() => reenviar(issue)).then((certo) => { if (!certo) e.target.disabled = false; }); } }))));
  } else if (status === 'fila') nos.push(el('p', { className: 'autor', textContent: textoFila(issue) }));
  else if (status === 'executando') nos.push(el('p', { className: 'autor', textContent: `${agente?.nome || 'A IA'} está trabalhando. Você pode fechar esta tela.` }));
  $('mensagens').replaceChildren(...nos);
  $('mensagens').scrollTop = $('mensagens').scrollHeight;
}

function ajustarComposicao() {
  const issue = estado.conversas.find((c) => c.number === estado.aberta);
  const manual = issue && agenteDe(issue)?.modo !== 'auto';
  const ocupado = issue && ['fila', 'executando'].includes(etiqueta(issue, 'status'));
  $('escolhas').hidden = Boolean(issue);
  $('arquivar').hidden = !issue;
  $('arquivar').textContent = issue && etiqueta(issue, 'status') === 'fila' ? 'Cancelar' : 'Arquivar';
  $('texto').placeholder = !issue ? 'Ex.: Escreva os testes do filtro de temperatura' : manual ? 'Cole aqui a resposta' : 'Responder ou pedir ajuste';
  $('enviar').textContent = !issue ? 'Enviar' : manual ? 'Guardar resposta' : 'Responder';
  $('enviar').disabled = Boolean(ocupado);
}

async function abrir(numero) {
  estado.aberta = numero; estado.assinatura = '';
  $('aviso').textContent = ''; $('texto').value = '';
  $('central').dataset.vista = 'conversa';
  mostrarLista(); ajustarComposicao();
  if (numero) { $('mensagens').replaceChildren(); await protegido(mostrarConversa); }
  else { estado.escolhaManual = false; marcarAgentes([estado.equipe.padrao]); mostrarInicio(); }
}

async function atualizar() {
  const todas = await api('GET', '/issues?state=open&per_page=100&sort=updated');
  estado.conversas = todas.filter((i) => !i.pull_request && etiqueta(i, 'ia'));
  mostrarLista(); ajustarComposicao();
  if (estado.aberta) await mostrarConversa();
}
async function protegido(fn) {
  try { await fn(); return true; } catch (e) { $('aviso').textContent = e.message; return false; }
}

const marcados = () => [...$('agentes').querySelectorAll('input:checked')].map((i) => i.value);
function marcarAgentes(ids) {
  $('agentes').querySelectorAll('input').forEach((i) => { i.checked = ids.includes(i.value); });
  acertarMaquina();
}
/** O primeiro toque troca a sugestão. O coordenador trabalha sozinho, porque ele já divide o pedido. */
function escolher(id, marcado) {
  const { coordenador } = estado.equipe;
  let ids = marcados();
  if (marcado) ids = !estado.escolhaManual || id === coordenador ? [id] : ids.filter((i) => i !== coordenador);
  estado.escolhaManual = true;
  marcarAgentes(ids);
}
function acertarMaquina() {
  const auto = estado.equipe.agentes.filter((a) => marcados().includes(a.id) && a.modo === 'auto');
  $('maquina').disabled = !auto.length;
  $('legenda').textContent = marcados().length > 1 ? 'Quem executa: cada IA recebe o comando e faz a parte dela' : 'Quem executa';
}

async function enviar(evento) {
  evento.preventDefault();
  const texto = $('texto').value.trim();
  if (!texto || $('enviar').disabled) return;
  $('enviar').disabled = true; $('aviso').textContent = 'Enviando';
  const certo = await protegido(async () => {
    const issue = estado.conversas.find((c) => c.number === estado.aberta);
    if (issue) {
      const manual = agenteDe(issue)?.modo !== 'auto';
      const outras = issue.labels.map((e) => e.name).filter((n) => !n.startsWith('status:'));
      // O status muda antes do comentário, para não sobrescrever o que o executor marcar.
      await api('PATCH', `/issues/${issue.number}`, { labels: [...outras, `status:${manual ? 'concluido' : 'fila'}`] });
      await api('POST', `/issues/${issue.number}/comments`, { body: manual ? `${COLADA}\n${texto}` : texto });
      return;
    }
    const ids = marcados();
    if (!ids.length) throw new Error('Escolha pelo menos uma IA.');
    let primeira;
    for (const id of ids) {
      const criada = await criarComando({ id, texto, projeto: $('projeto').value, maquina: $('maquina').value });
      primeira ??= criada;
      // Tira da seleção o que já foi: se o próximo falhar, reenviar não duplica.
      $('agentes').querySelector(`input[value="${CSS.escape(id)}"]`).checked = false;
    }
    estado.aberta = primeira.number; estado.assinatura = '';
  });
  $('enviar').disabled = false;
  if (!certo) return;
  $('texto').value = ''; $('aviso').textContent = '';
  await protegido(atualizar);
}

async function entrar(repo, token) {
  api = demo ? (await import('./demo.js')).api : apiGithub(repo, token);
  [estado.equipe, estado.projetos] = await Promise.all([lerConfig('equipe'), lerConfig('projetos')]);
  $('filtro').replaceChildren(new Option('Todos os projetos', ''), ...estado.projetos.map((p) => new Option(p.nome, p.id)));
  $('projeto').replaceChildren(...estado.projetos.map((p) => new Option(p.nome, p.id)));
  $('maquina').replaceChildren(...estado.equipe.maquinas.map((m) => new Option(m.nome, m.id)));
  $('agentes').replaceChildren(...estado.equipe.agentes.map((a) => el('label', { title: a.cargo },
    el('input', { type: 'checkbox', value: a.id, id: `ia-${a.id}`, onchange: (e) => escolher(a.id, e.target.checked) }),
    el('span', { textContent: a.nome }))));
  $('entrada').hidden = true; $('central').hidden = false;
  await abrir(null);
  $('central').dataset.vista = 'lista';
  await atualizar();
  setInterval(() => { if (!document.hidden) protegido(atualizar); }, 10000);
}
const guardados = [sessionStorage, localStorage];
const esquecer = () => guardados.forEach((g) => g.removeItem('central-ia'));

$('form-entrada').onsubmit = async (e) => {
  e.preventDefault();
  const acesso = { repo: $('repo').value.trim(), token: $('token').value.trim() };
  $('erro-entrada').textContent = '';
  try {
    await entrar(acesso.repo, acesso.token);
    esquecer();
    ($('lembrar').checked ? localStorage : sessionStorage).setItem('central-ia', JSON.stringify(acesso));
    $('token').value = '';
  } catch (erro) { $('erro-entrada').textContent = erro.message; }
};
$('composicao').onsubmit = enviar;
$('texto').oninput = () => { if (!estado.aberta && !estado.escolhaManual) marcarAgentes(sugerir($('texto').value, estado.equipe)); };
$('filtro').onchange = mostrarLista;
$('novo').onclick = () => { abrir(null); $('texto').focus(); };
$('voltar').onclick = () => { $('central').dataset.vista = 'lista'; };
$('sair').onclick = () => { esquecer(); location.reload(); };
$('arquivar').onclick = () => protegido(async () => {
  await api('PATCH', `/issues/${estado.aberta}`, { state: 'closed' });
  await abrir(null); $('central').dataset.vista = 'lista'; await atualizar();
});

const salvo = guardados.map((g) => g.getItem('central-ia')).find(Boolean);
if (demo) entrar();
else if (salvo) {
  const { repo, token } = JSON.parse(salvo);
  entrar(repo, token).catch((e) => { $('repo').value = repo; $('entrada').hidden = false; $('erro-entrada').textContent = e.message; });
} else $('entrada').hidden = false;
