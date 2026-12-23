// Dados de exemplo para conhecer o painel sem chave: abra index.html?demo
const agora = Date.now();
const min = (n) => new Date(agora - n * 60000).toISOString();
const ag = (id, nome, cargo, modo, palavras, url) => ({ id, nome, cargo, modo, palavras, url, papel: `Você cuida de: ${cargo}.` });
const config = {
  equipe: {
    padrao: 'opencode', coordenador: 'coordenador', maquinas: [{ id: 'servidor', nome: 'Servidor' }, { id: 'notebook', nome: 'Notebook' }],
    agentes: [
      ag('coordenador', 'Claude coordena', 'Divide pedidos grandes e junta os resultados', 'auto', ['planeje', 'coordene', 'organize']),
      ag('claude', 'Claude', 'Engenharia crítica e integração', 'auto', ['firmware', 'segurança', 'protocolo']),
      ag('antigravity', 'Antigravity', 'Arquitetura, telas e revisão', 'auto', ['tela', 'revisar', 'revise', 'arquitetura']),
      ag('opencode', 'OpenCode', 'Tarefas pequenas, testes e configuração', 'auto', ['teste', 'testes', 'filtro']),
      ag('perplexity', 'Perplexity', 'Pesquisa de peças, normas e preços', 'manual', ['pesquise', 'datasheet', 'preço'], 'https://www.perplexity.ai/'),
      ag('chatgpt', 'ChatGPT', 'Manuais, e-mails e textos', 'manual', ['manual', 'e-mail', 'texto'], 'https://chatgpt.com/'),
    ],
  },
  projetos: [{ id: 'exemplo', nome: 'Projeto de exemplo' }, { id: 'site', nome: 'Site de exemplo' }],
};
const rotulos = (...nomes) => nomes.map((name) => ({ name }));
const R = '<!-- central-ia:resposta -->\n';
let issues = [
  { number: 5, title: 'Planeje o aviso de temperatura alta', labels: rotulos('ia:coordenador', 'projeto:exemplo', 'maquina:servidor', 'modo:auto', 'status:concluido'), created_at: min(12) },
  { number: 4, title: 'Escreva os testes do filtro de temperatura', labels: rotulos('ia:opencode', 'projeto:exemplo', 'maquina:servidor', 'modo:auto', 'status:concluido'), created_at: min(38) },
  { number: 3, title: 'Revise a tela inicial e liste os problemas', labels: rotulos('ia:antigravity', 'projeto:site', 'maquina:notebook', 'modo:auto', 'status:executando'), created_at: min(6) },
  { number: 2, title: 'Pesquise o datasheet do sensor SHT31', labels: rotulos('ia:perplexity', 'projeto:exemplo', 'status:manual'), created_at: min(90) },
  { number: 1, title: 'Confira a segurança do protocolo', labels: rotulos('ia:claude', 'projeto:exemplo', 'maquina:servidor', 'modo:auto', 'status:falhou'), created_at: min(200) },
].map((i) => ({ ...i, body: i.title }));
const falas = {
  5: [{ id: 5, created_at: min(9), body: `${R}Dividi em três tarefas. A pesquisa vem primeiro, porque define o limite do aviso.\n\n\`\`\`plano\n${JSON.stringify([{ ia: 'perplexity', comando: 'Pesquise a faixa de temperatura recomendada para salas técnicas, com fontes.' }, { ia: 'opencode', comando: 'Crie a função de aviso em src/aviso.js, com testes para valores no limite.' }, { ia: 'antigravity', comando: 'Revise a função de aviso em src/aviso.js e liste só problemas reais.' }])}\n\`\`\`` }],
  4: [{ id: 1, created_at: min(31), body: `${R}Escrevi 6 testes para o filtro, incluindo leitura vazia e sensor travado.\n\n\`\`\`\nfiltrar([21, 22, 22, 60]) // descarta 60\n\`\`\`\n\n---\n1 arquivo(s) alterado(s), ainda não testado(s): testes/filtro.test.js` }],
  1: [{ id: 2, created_at: min(196), body: `${R}Não consegui concluir.\n\nLimite de uso atingido. Tente de novo mais tarde ou escolha outra IA.` }],
};
let proximo = 6;
export async function api(metodo, caminho, corpo) {
  const cfg = caminho.match(/config\/(\w+)\.json/);
  if (cfg) return { content: btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(config[cfg[1]])))) };
  const n = Number(caminho.match(/issues\/(\d+)/)?.[1]);
  if (caminho.includes('/comments')) {
    falas[n] ??= [];
    if (metodo === 'POST') falas[n].push({ id: Date.now(), created_at: new Date().toISOString(), body: corpo.body });
    return structuredClone(falas[n]);
  }
  if (metodo === 'PATCH') {
    if (corpo.state === 'closed') issues = issues.filter((i) => i.number !== n);
    else issues.find((i) => i.number === n).labels = rotulos(...corpo.labels);
    return {};
  }
  if (metodo === 'POST') {
    const nova = { ...corpo, number: proximo++, labels: rotulos(...corpo.labels), created_at: new Date().toISOString() };
    issues.unshift(nova);
    return structuredClone(nova);
  }
  const origem = decodeURIComponent(caminho).match(/labels=(origem:\d+)/)?.[1];
  return structuredClone(origem ? issues.filter((i) => i.labels.some((l) => l.name === origem)) : issues);
}
