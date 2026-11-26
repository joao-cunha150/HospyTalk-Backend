// Especificação OpenAPI 3.0 da API do HospyTalk, servida em /api-docs/openapi.json e exibida pelo Swagger UI em /api-docs.
// Mantida junto do código; um teste automatizado confere que cada rota documentada existe de fato no servidor.
const json = (schema, example) => ({ "application/json": { schema, ...(example !== undefined ? { example } : {}) } });
const ref = (n) => ({ $ref: "#/components/schemas/" + n });
const errRes = (d) => ({ description: d, content: json(ref("Erro"), { error: "Mensagem explicando o problema." }) });
const E = {
  400: errRes("Dados inválidos ou incompletos."),
  401: errRes("Sem token, token inválido ou sessão expirada."),
  403: errRes("O perfil do usuário não tem permissão para esta ação."),
  404: errRes("Recurso não encontrado."),
  410: errRes("Pesquisa indisponível (setor desativado)."),
  429: errRes("Muitas tentativas. Aguarde e tente novamente."),
};
const P = {
  setor: { name: "setor", in: "path", required: true, schema: { type: "string", example: "recepcao" }, description: "Identificação (slug) do setor, por exemplo `recepcao`." },
  id: (d = "Identificador") => ({ name: "id", in: "path", required: true, schema: { type: "string" }, description: d }),
};
// Filtros comuns de dashboard, manifestações, exportação e relatório.
const FILTROS = [
  ["sector", "Identificação do setor."], ["shift", "Expediente (`manhã`, `tarde`, `noite` ou o id configurado)."], ["attendance", "Tipo de atendimento (ex.: `Internação`)."],
  ["team", "Equipe (contexto de análise, nunca responsabilização individual)."], ["type", "Classificação: `reclamacao`, `elogio`, `sugestao` ou `solicitacao`."],
  ["status", "Status da manifestação: `novo`, `em análise`, `em andamento`, `respondida` ou `concluída`."], ["search", "Texto contido na mensagem."],
  ["from", "Data inicial `AAAA-MM-DD` (fuso do hospital)."], ["to", "Data final `AAAA-MM-DD` (fuso do hospital)."],
].map(([name, description]) => ({ name, in: "query", required: false, schema: { type: "string" }, description }));

const SEC = [{ bearerAuth: [] }];
// op(): monta uma operação. `ok` = [código, descrição, schema?, content-type?]; `codes` = códigos de erro possíveis.
function op(tag, summary, { description = "", params = [], body, bodyExamples, bodyRequired = true, ok = [200, "Sucesso."], codes = [], pub = false, perfis } = {}) {
  const content = ok[2] ? (ok[3] ? { [ok[3]]: { schema: ok[2] } } : json(ok[2])) : undefined;
  const o = {
    tags: [tag], summary, description: [description, perfis ? `**Perfis:** ${perfis}.` : ""].filter(Boolean).join("\n\n"), security: pub ? [] : SEC,
    ...(params.length ? { parameters: params } : {}),
    ...(body ? { requestBody: { required: bodyRequired, content: { "application/json": { schema: body, ...(bodyExamples ? { examples: bodyExamples } : {}) } } } } : {}),
    responses: { [ok[0]]: { description: ok[1], ...(content ? { content } : {}) } },
  };
  for (const c of [...(pub ? [] : [401]), ...codes]) o.responses[c] = E[c];
  return o;
}
// Exemplos (fictícios) de cadastro para cada formato de pergunta.
const EX_CRIAR = {
  "Nota de 1 a 10": { summary: "Nota de 1 a 10", value: { title: "Como avalia a limpeza do ambiente?", type: "numeric", scaleMax: 10, required: true } },
  "Nota de 1 a 5 (carinhas)": { summary: "Nota de 1 a 5 com carinhas", value: { title: "Como foi seu atendimento na enfermagem?", type: "faces", required: true } },
  "Sim ou não": { summary: "Sim ou não", value: { title: "A equipe explicou adequadamente os procedimentos?", type: "yesno", required: false } },
  "Escolha única": { summary: "Escolha única (uma alternativa)", value: { title: "O tempo de espera foi satisfatório?", type: "choice", options: ["Muito rápido", "Adequado", "Demorado", "Muito demorado"], required: true } },
  "Múltipla escolha": { summary: "Múltipla escolha (várias alternativas)", value: { title: "O que mais gostou no atendimento?", type: "multiple", options: ["Cordialidade", "Rapidez", "Clareza das informações", "Conforto", "Limpeza"] } },
  "Texto livre": { summary: "Resposta escrita", value: { title: "Gostaria de deixar alguma sugestão?", type: "text", helpText: "Escreva com suas palavras (opcional).", required: false } },
};
const EX_EDITAR = {
  "Editar texto e obrigatoriedade": { summary: "Editar", value: { title: "Como avalia o atendimento na recepção?", required: true } },
  "Desativar (sai da pesquisa)": { summary: "Desativar", value: { active: false } },
  "Ativar": { summary: "Ativar", value: { active: true } },
  "Adicionar alternativa": { summary: "Alternativas (escolha única/múltipla)", value: { options: ["Muito rápido", "Adequado", "Demorado", "Muito demorado", "Não sei informar"] } },
  "Restaurar pergunta arquivada": { summary: "Restaurar", value: { restore: true } },
};
const CSV = { type: "string", description: "Arquivo CSV (UTF-8 com BOM, separador vírgula)." };
const BIN = { type: "string", format: "binary" };

function buildSpec() {
  const paths = {
    // ---------- Autenticação ----------
    "/api/login": { post: op("Autenticação", "Entrar e obter o token", { pub: true, description: "Devolve um token assinado (HMAC-SHA256, válido por 12 horas). Use-o no botão **Authorize** ou no cabeçalho `Authorization: Bearer <token>`. Após 8 falhas seguidas o acesso é bloqueado por alguns minutos (429).", body: ref("LoginRequest"), ok: [200, "Login realizado.", ref("LoginResponse")], codes: [401, 429] }) },
    "/api/me": { get: op("Autenticação", "Dados do usuário logado", { ok: [200, "Perfil do usuário.", ref("Usuario")] }) },
    "/api/me/password": { patch: op("Autenticação", "Trocar a própria senha", { body: ref("TrocaSenha"), ok: [200, "Senha alterada.", { type: "object", properties: { ok: { type: "boolean" } } }], codes: [400, 429] }) },

    // ---------- Pesquisa pública ----------
    "/api/sectors": { get: op("Pesquisa pública", "Listar setores ativos", { pub: true, ok: [200, "Setores ativos.", { type: "array", items: ref("Setor") }] }) },
    "/api/survey": { get: op("Pesquisa pública", "Perguntas da pesquisa de um setor", { pub: true, description: "Devolve as perguntas específicas **ativas** do setor e, **sempre por último**, a pergunta geral obrigatória (nota de 1 a 10). Também traz aviso de privacidade, tipo de atendimento e profissional responsável (opcionais, conforme as configurações).", params: [{ name: "sector", in: "query", required: true, schema: { type: "string", example: "recepcao" }, description: "Identificação do setor." }], ok: [200, "Pesquisa do setor.", ref("Pesquisa")], codes: [404, 410] }) },
    "/api/responses": { post: op("Pesquisa pública", "Enviar uma resposta de pesquisa", { pub: true, description: "A **pergunta geral (1 a 10) é obrigatória** e validada no servidor: sem ela, ou com valor fora de 1–10, a resposta é recusada (400). O expediente é calculado pelo servidor. Telefone é opcional. Limitado por IP (429).", body: ref("RespostaPesquisa"), ok: [201, "Resposta registrada.", { type: "object", properties: { ok: { type: "boolean" }, id: { type: "integer" } } }], codes: [400, 410, 429] }) },
    "/api/blackboard": { get: op("Painel público", "Indicadores agregados para a TV", { pub: true, description: "Somente dados agregados: nunca nomes, telefones nem mensagens.", ok: [200, "Indicadores agregados.", ref("Indicadores")] }) },

    // ---------- Indicadores e relatórios ----------
    "/api/dashboard": { get: op("Indicadores e relatórios", "Dashboard de indicadores", { description: "Aceita os filtros abaixo. O Gestor de Setor só enxerga os próprios setores.", perfis: "Admin Total e Gestor de Setor (Ouvidoria recebe 403)", params: FILTROS, ok: [200, "Indicadores.", ref("Indicadores")], codes: [403] }) },
    "/api/report": { get: op("Indicadores e relatórios", "Relatório (JSON)", { description: "Mesmo conteúdo do PDF e do Excel. Traz nome do relatório, período, setor, expediente, tipo de atendimento, quem gerou (nome e perfil) e data/hora da geração.", perfis: "todos (escopo do perfil)", params: FILTROS, ok: [200, "Relatório.", ref("Relatorio")], codes: [400] }) },
    "/api/report.pdf": { get: op("Indicadores e relatórios", "Relatório em PDF", { perfis: "todos (escopo do perfil)", params: FILTROS, ok: [200, "Arquivo PDF.", BIN, "application/pdf"], codes: [400] }) },
    "/api/report.xlsx": { get: op("Indicadores e relatórios", "Relatório em Excel (.xlsx)", { perfis: "todos (escopo do perfil)", params: FILTROS, ok: [200, "Planilha do Excel.", BIN, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], codes: [400] }) },
    "/api/export": { get: op("Indicadores e relatórios", "Exportar avaliações em CSV", { description: "A coluna de telefone só existe para Ouvidoria e Admin Total. A exportação é registrada na auditoria.", params: FILTROS, ok: [200, "Arquivo CSV.", CSV, "text/csv"] }) },

    // ---------- Ouvidoria ----------
    "/api/manifestations": { get: op("Ouvidoria", "Listar manifestações", { description: "Telefone, providências e observações internas só aparecem para Ouvidoria e Admin Total.", params: FILTROS, ok: [200, "Manifestações.", { type: "array", items: ref("Manifestacao") }] }) },
    "/api/manifestations/{id}": { patch: op("Ouvidoria", "Atualizar status e registrar providência, resposta ou observação", { description: "Status: `novo`, `em análise`, `em andamento`, `respondida`, `concluída`. **Concluir exige providência ou justificativa** (`action` ou `reply`, agora ou registrada antes). Responder sem informar status passa a manifestação para `respondida`. Tudo entra no histórico.", perfis: "Ouvidoria e Admin Total", params: [P.id("Número da manifestação (id da resposta).")], body: ref("AtualizaManifestacao"), ok: [200, "Manifestação atualizada.", { type: "object", properties: { manifestation: ref("Manifestacao") } }], codes: [400, 403, 404] }) },

    // ---------- Perguntas ----------
    "/api/questions/general": {
      get: op("Perguntas", "Consultar a pergunta geral (1 a 10)", { description: "A pergunta geral é única, obrigatória, vale para todos os setores e é sempre a última da pesquisa.", ok: [200, "Pergunta geral.", { type: "object", properties: { question: ref("Pergunta"), editable: { type: "boolean", description: "Verdadeiro só para o Admin Total." } } }] }),
      patch: op("Perguntas", "Editar a pergunta geral", { description: "Altera texto, texto de apoio e limites crítico/positivo. **Não é possível** removê-la, desativá-la, torná-la opcional nem mudar a escala (1 a 10): esses campos são forçados pelo servidor.", perfis: "Admin Total", body: ref("PerguntaGeralInput"), ok: [200, "Pergunta geral atualizada.", { type: "object", properties: { question: ref("Pergunta") } }], codes: [400, 403] }),
    },
    "/api/questions/{setor}": {
      get: op("Perguntas", "Listar as perguntas específicas de um setor", { description: "Inclui as perguntas **arquivadas** (`deletedAt` preenchido) e `usage` (quantidade de respostas já registradas). A pergunta geral não faz parte desta lista.", perfis: "Admin Total (qualquer setor) e Gestor do setor", params: [P.setor], ok: [200, "Perguntas do setor.", { type: "object", properties: { questions: { type: "array", items: ref("Pergunta") } } }], codes: [403, 404] }),
      post: op("Perguntas", "Criar pergunta específica do setor", { description: "A pergunta pertence somente ao setor informado e aparece antes da pergunta geral. O título não se repete no mesmo setor (400).\n\n**Formatos (`type`) e campos:**\n\n| Formato | `type` | Campos específicos |\n|---|---|---|\n| Nota de 1 a 10 | `numeric` | `scaleMax: 10` |\n| Nota de 1 a 5 | `faces` (carinhas) ou `numeric` com `scaleMax: 5` | — |\n| Sim ou não | `yesno` | — |\n| Escolha única | `choice` | `options` (2 a 12 alternativas, sem repetição) |\n| Múltipla escolha | `multiple` | `options` (2 a 12 alternativas, sem repetição) |\n| Resposta escrita | `text` | — |\n\nCampos comuns: `title` (até 200 caracteres), `helpText`, `required`, `active` e `order`.", perfis: "Admin Total (qualquer setor) e Gestor do setor", params: [P.setor], body: ref("PerguntaInput"), bodyExamples: EX_CRIAR, ok: [201, "Pergunta criada.", { type: "object", properties: { question: ref("Pergunta") } }], codes: [400, 403, 404] }),
    },
    "/api/questions/{setor}/{id}": {
      patch: op("Perguntas", "Editar, ativar, desativar ou restaurar pergunta do setor", { description: "Envie só os campos que deseja alterar. `active: false` desativa (a pergunta sai da pesquisa, mas continua cadastrada); `active: true` ativa; `restore: true` devolve uma pergunta **arquivada** à pesquisa. Perguntas arquivadas não podem ser editadas antes de restauradas.\n\n**Com respostas já gravadas** o formato não muda: não é possível trocar o `type`, a `scaleMax` nem remover/renomear alternativas já existentes (400); é possível editar texto, orientação, obrigatoriedade, ordem e acrescentar alternativas.", perfis: "Admin Total (qualquer setor) e Gestor do setor", params: [P.setor, P.id("Identificador da pergunta (ex.: `q-1732500000000-ab1`).")], body: ref("PerguntaInput"), bodyExamples: EX_EDITAR, bodyRequired: true, ok: [200, "Pergunta atualizada.", { type: "object", properties: { question: ref("Pergunta") } }], codes: [400, 403, 404] }),
      delete: op("Perguntas", "Excluir ou arquivar pergunta do setor", { description: "**Sem respostas** vinculadas, a pergunta é removida de vez (`204`). **Com respostas**, ela é **arquivada** (`200 {\"mode\":\"archived\",\"responses\":N}`): sai da pesquisa, mas o histórico e as respostas antigas permanecem ligados a ela (snapshot da época). Uma pergunta arquivada pode ser restaurada com `PATCH {restore:true}`.", perfis: "Admin Total (qualquer setor) e Gestor do setor", params: [P.setor, P.id("Identificador da pergunta.")], ok: [204, "Pergunta removida de vez (não tinha respostas)."], codes: [403, 404] }),
    },
    "/api/question-order/{setor}": { put: op("Perguntas", "Definir a ordem das perguntas do setor", { perfis: "Admin Total (qualquer setor) e Gestor do setor", params: [P.setor], body: { type: "object", required: ["ids"], properties: { ids: { type: "array", items: { type: "string" }, description: "Identificadores das perguntas na ordem desejada." } } }, ok: [200, "Nova ordem.", { type: "object", properties: { questions: { type: "array", items: ref("Pergunta") } } }], codes: [400, 403] }) },

    // ---------- Configurações ----------
    "/api/settings": { get: op("Configurações", "Consultar fuso, expedientes e recursos opcionais", { ok: [200, "Configurações atuais.", ref("Configuracoes")] }) },
    "/api/admin/settings": { put: op("Configurações", "Alterar fuso, expedientes e recursos opcionais", { description: "Expedientes que já têm avaliações não podem ser removidos.", perfis: "Admin Total", body: ref("ConfiguracoesInput"), ok: [200, "Configurações atualizadas.", ref("Configuracoes")], codes: [400, 403] }) },
    "/api/admin/terms": { get: op("Configurações", "Aviso de privacidade global", { perfis: "Admin Total", ok: [200, "Aviso de privacidade.", ref("Termo")], codes: [403] }), put: op("Configurações", "Alterar o aviso de privacidade global", { perfis: "Admin Total", body: ref("TermoInput"), ok: [200, "Aviso atualizado (nova versão).", { type: "object", properties: { term: ref("Termo") } }], codes: [403] }) },
    "/api/admin/terms/{setor}": { get: op("Configurações", "Aviso de privacidade de um setor", { perfis: "Admin Total", params: [P.setor], ok: [200, "Aviso do setor (ou o global, herdado).", ref("Termo")], codes: [403] }), put: op("Configurações", "Alterar o aviso de privacidade de um setor", { perfis: "Admin Total", params: [P.setor], body: ref("TermoInput"), ok: [200, "Aviso atualizado.", { type: "object", properties: { term: ref("Termo") } }], codes: [403] }) },
    "/api/admin/image-terms": { get: op("Configurações", "Termo de uso de imagem global", { perfis: "Admin Total", ok: [200, "Termo de imagem.", ref("Termo")], codes: [403] }), put: op("Configurações", "Alterar o termo de uso de imagem global", { perfis: "Admin Total", body: ref("TermoInput"), ok: [200, "Termo atualizado.", { type: "object", properties: { term: ref("Termo") } }], codes: [403] }) },
    "/api/admin/image-terms/{setor}": { get: op("Configurações", "Termo de uso de imagem de um setor", { perfis: "Admin Total", params: [P.setor], ok: [200, "Termo do setor.", ref("Termo")], codes: [403] }), put: op("Configurações", "Alterar o termo de imagem de um setor", { perfis: "Admin Total", params: [P.setor], body: ref("TermoInput"), ok: [200, "Termo atualizado.", { type: "object", properties: { term: ref("Termo") } }], codes: [403] }) },
    "/api/admin/audit": { get: op("Configurações", "Últimas 100 alterações registradas", { perfis: "Admin Total", ok: [200, "Registros de auditoria.", { type: "array", items: ref("Auditoria") }], codes: [403] }) },
    "/api/admin/professionals": {
      get: op("Configurações", "Listar profissionais (recurso opcional)", { description: "Vazio por padrão: nenhum profissional é pré-cadastrado.", perfis: "Admin Total", ok: [200, "Profissionais.", { type: "array", items: ref("Profissional") }], codes: [403] }),
      post: op("Configurações", "Cadastrar profissional", { perfis: "Admin Total", body: ref("ProfissionalInput"), ok: [201, "Profissional criado.", { type: "object", properties: { professional: ref("Profissional") } }], codes: [400, 403] }),
    },
    "/api/admin/professionals/{id}": {
      patch: op("Configurações", "Editar profissional", { perfis: "Admin Total", params: [P.id("Identificador do profissional.")], body: ref("ProfissionalInput"), ok: [200, "Profissional atualizado.", { type: "object", properties: { professional: ref("Profissional") } }], codes: [400, 403, 404] }),
      delete: op("Configurações", "Remover (ou arquivar) profissional", { description: "Se já foi informado em avaliações, é arquivado (`200`); caso contrário é removido (`204`).", perfis: "Admin Total", params: [P.id("Identificador do profissional.")], ok: [204, "Profissional removido."], codes: [403, 404] }),
    },

    // ---------- Setores ----------
    "/api/admin/sectors": {
      get: op("Setores e usuários", "Listar todos os setores (inclusive inativos)", { perfis: "Admin Total", ok: [200, "Setores.", { type: "array", items: ref("Setor") }], codes: [403] }),
      post: op("Setores e usuários", "Criar setor", { description: "A identificação (slug) é única e define a URL estável da pesquisa: `/pesquisa/<slug>`.", perfis: "Admin Total", body: ref("SetorInput"), ok: [201, "Setor criado.", { type: "object", properties: { sector: ref("Setor"), publicUrl: { type: "string", example: "/pesquisa/centro-cirurgico" } } }], codes: [400, 403] }),
    },
    "/api/admin/sectors/{setor}": {
      patch: op("Setores e usuários", "Editar nome, descrição ou status do setor", { description: "A identificação (slug) não muda, para que os QR Codes impressos continuem válidos.", perfis: "Admin Total", params: [P.setor], body: ref("SetorInput"), ok: [200, "Setor atualizado.", { type: "object", properties: { sector: ref("Setor") } }], codes: [403, 404] }),
      delete: op("Setores e usuários", "Desativar setor", { description: "Desativação lógica: o histórico é preservado.", perfis: "Admin Total", params: [P.setor], ok: [200, "Setor desativado.", { type: "object", properties: { sector: ref("Setor") } }], codes: [403, 404] }),
    },
    "/api/admin/users": {
      get: op("Setores e usuários", "Listar usuários (sem senhas)", { perfis: "Admin Total", ok: [200, "Usuários.", { type: "array", items: ref("Usuario") }], codes: [403] }),
      post: op("Setores e usuários", "Criar usuário", { description: "E-mail único; senha com no mínimo 8 caracteres; Gestor de Setor exige ao menos um setor.", perfis: "Admin Total", body: ref("UsuarioInput"), ok: [201, "Usuário criado.", { type: "object", properties: { user: ref("Usuario") } }], codes: [400, 403] }),
    },
    "/api/admin/users/{id}": { patch: op("Setores e usuários", "Editar usuário (perfil, setores, status ou senha)", { description: "Ninguém altera o próprio perfil nem se desativa; sempre resta ao menos um Admin Total ativo.", perfis: "Admin Total", params: [P.id("Número do usuário.")], body: ref("UsuarioInput"), ok: [200, "Usuário atualizado.", { type: "object", properties: { user: ref("Usuario") } }], codes: [400, 403, 404] }) },
  };

  // Excluir com respostas arquiva (200); sem respostas remove (204).
  paths["/api/questions/{setor}/{id}"].delete.responses[200] = { description: "Pergunta **arquivada** (tinha respostas): sai da pesquisa e preserva o histórico.", content: json({ type: "object", properties: { mode: { type: "string", example: "archived" }, responses: { type: "integer", description: "Respostas vinculadas." } } }) };
  // Resultados por pergunta (relatórios).
  paths["/api/question-results"] = { get: op("Indicadores e relatórios", "Resultados por pergunta (por setor)", { description: "Para cada setor, o resultado de cada pergunta específica com respostas, conforme o formato: **notas** (`faces`/`numeric`) trazem média e distribuição; **sim/não** e **escolhas** trazem distribuição por alternativa (na múltipla escolha, % sobre quem respondeu); **texto** traz as respostas escritas (nunca viram nota nem média). Usa os mesmos filtros e o mesmo escopo de perfil do dashboard. Os resultados vêm do *snapshot* gravado em cada resposta, então perguntas editadas, desativadas ou arquivadas continuam ligadas ao histórico; setores nunca se misturam. A pergunta geral (1–10) fica no dashboard e no NPS.", perfis: "todos (escopo do perfil)", params: FILTROS, ok: [200, "Resultados por pergunta.", ref("ResultadosPerguntas")] }) };
  const Escala10 = { type: "integer", minimum: 1, maximum: 10 };
  const schemas = {
    Erro: { type: "object", properties: { error: { type: "string" } } },
    LoginRequest: { type: "object", required: ["email", "password"], properties: { email: { type: "string", format: "email", example: "ouvidoria@voz.local" }, password: { type: "string", format: "password", example: "<sua-senha>" } } },
    LoginResponse: { type: "object", properties: { token: { type: "string", description: "Token assinado (JWT-like, HMAC-SHA256), válido por 12 horas.", example: "<token>" }, user: ref("Usuario") } },
    TrocaSenha: { type: "object", required: ["current", "next"], properties: { current: { type: "string", format: "password" }, next: { type: "string", format: "password", minLength: 8 } } },
    Usuario: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" }, email: { type: "string" }, role: { type: "string", enum: ["SUPER_ADMIN", "OUVIDORIA", "ADMIN_SETOR"] }, sectorSlugs: { type: "array", items: { type: "string" } }, active: { type: "boolean" } } },
    UsuarioInput: { type: "object", properties: { name: { type: "string" }, email: { type: "string", format: "email" }, password: { type: "string", format: "password", minLength: 8 }, role: { type: "string", enum: ["SUPER_ADMIN", "OUVIDORIA", "ADMIN_SETOR"] }, sectorSlugs: { type: "array", items: { type: "string" } }, active: { type: "boolean" } } },
    Setor: { type: "object", properties: { id: { type: "integer" }, slug: { type: "string", example: "recepcao" }, name: { type: "string", example: "Recepção" }, description: { type: "string" }, active: { type: "boolean" } } },
    SetorInput: { type: "object", properties: { name: { type: "string" }, slug: { type: "string", description: "Só na criação." }, description: { type: "string" }, active: { type: "boolean" } } },
    Pergunta: { type: "object", properties: { id: { type: "string", example: "q-1732500000000" }, title: { type: "string", example: "Como avalia o atendimento na recepção?" }, helpText: { type: "string" }, type: { type: "string", enum: ["numeric", "faces", "yesno", "choice", "multiple", "text"], description: "`numeric` = nota (1–5 ou 1–10, conforme `scaleMax`); `faces` = nota de 1 a 5 com carinhas; `choice` = escolha única; `multiple` = múltipla escolha." }, scaleMax: { type: "integer", enum: [5, 10], description: "Só para `numeric` (e `faces` = 5)." }, options: { type: "array", items: { type: "string" }, description: "Alternativas de `choice` e `multiple`." }, required: { type: "boolean" }, order: { type: "integer" }, active: { type: "boolean" }, deletedAt: { type: "string", format: "date-time", description: "Preenchido quando a pergunta está **arquivada**." }, version: { type: "integer" }, usage: { type: "integer", description: "Quantidade de respostas já registradas." } } },
    PerguntaInput: { type: "object", required: ["title", "type"], properties: { title: { type: "string", maxLength: 200, example: "Como foi seu atendimento na enfermagem?" }, helpText: { type: "string", maxLength: 300 }, type: { type: "string", enum: ["numeric", "faces", "yesno", "choice", "multiple", "text"] }, scaleMax: { type: "integer", enum: [5, 10], description: "Só para `numeric` (padrão 10)." }, options: { type: "array", items: { type: "string", maxLength: 80 }, minItems: 2, maxItems: 12, description: "Obrigatório para `choice` e `multiple` (2 a 12 alternativas, sem repetição). Ignorado nos demais formatos." }, required: { type: "boolean", description: "Obrigatória (verdadeiro) ou opcional." }, order: { type: "integer" }, active: { type: "boolean" }, restore: { type: "boolean", description: "Só em `PATCH`: restaura uma pergunta arquivada." } } },
    ResultadosPerguntas: { type: "object", properties: { sectors: { type: "array", items: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" }, questions: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, type: { type: "string" }, typeLabel: { type: "string" }, status: { type: "string", enum: ["ativa", "inativa", "arquivada", "removida"] }, answered: { type: "integer" }, average: { type: "number", nullable: true, description: "Só para notas." }, distribution: { type: "array", items: { type: "object", properties: { label: { type: "string" }, count: { type: "integer" }, percent: { type: "integer" } } } }, texts: { type: "array", description: "Só para texto livre.", items: { type: "object", properties: { date: { type: "string" }, shift: { type: "string" }, text: { type: "string" } } } } } } } } } } } },
    PerguntaGeralInput: { type: "object", properties: { title: { type: "string" }, helpText: { type: "string" }, criticalLimit: { ...Escala10, example: 4 }, positiveLimit: { ...Escala10, example: 8 } } },
    Pesquisa: { type: "object", properties: { questions: { type: "array", items: ref("Pergunta"), description: "Perguntas do setor e, por último, a pergunta geral (`id: \"general\"`, 1 a 10, obrigatória)." }, term: ref("Termo"), imageTerm: { nullable: true, type: "object" }, attendance: { type: "object", properties: { enabled: { type: "boolean" }, options: { type: "array", items: { type: "string" } } } }, professional: { type: "object", properties: { enabled: { type: "boolean" }, options: { type: "array", items: { type: "object" } } } } } },
    RespostaPesquisa: { type: "object", required: ["sectorSlug", "privacy", "answers"], properties: { sectorSlug: { type: "string", example: "recepcao" }, privacy: { type: "boolean", description: "Ciência do aviso de privacidade (obrigatório)." }, answers: { type: "array", items: { type: "object", required: ["questionId", "value"], properties: { questionId: { type: "string", example: "general" }, value: { description: "Depende do formato da pergunta: **nota** = inteiro dentro da escala (`general`: 1 a 10; `faces`: 1 a 5; `numeric`: 1 a `scaleMax`); **sim/não** = `\"Sim\"` ou `\"Não\"`; **escolha única** = uma das `options` (texto); **múltipla escolha** = lista de `options` sem repetição; **texto** = string de até 1000 caracteres. Valor inválido = 400." } } }, description: "Deve conter a pergunta `general` (1 a 10) e as obrigatórias do setor, cada uma no formato correto." }, manifestationType: { type: "string", enum: ["reclamacao", "elogio", "sugestao", "solicitacao"] }, message: { type: "string", maxLength: 1200 }, phone: { type: "string", description: "Opcional; só para retorno da Ouvidoria.", example: "(00) 00000-0000" }, anonymous: { type: "boolean" }, attendanceType: { type: "string" }, professionalId: { type: "string" }, imageConsent: { type: "boolean" } } },
    Manifestacao: { type: "object", properties: { id: { type: "integer" }, sectorSlug: { type: "string" }, rating: Escala10, shift: { type: "string" }, manifestationType: { type: "string" }, message: { type: "string" }, status: { type: "string", enum: ["novo", "em análise", "em andamento", "respondida", "concluída"] }, createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" }, phone: { type: "string", description: "Somente para Ouvidoria e Admin Total." }, notes: { type: "array", items: { type: "object", properties: { by: { type: "string" }, kind: { type: "string", enum: ["status", "providência", "resposta", "observação"] }, text: { type: "string" }, createdAt: { type: "string", format: "date-time" } } } } } },
    AtualizaManifestacao: { type: "object", properties: { status: { type: "string", enum: ["novo", "em análise", "em andamento", "respondida", "concluída"] }, action: { type: "string", maxLength: 1000, description: "Providência ou justificativa." }, reply: { type: "string", maxLength: 1000, description: "Resposta ao paciente." }, note: { type: "string", maxLength: 1000, description: "Observação interna." } } },
    Indicadores: { type: "object", description: "Totais, notas, NPS, evoluções e quebras por setor, expediente e equipe.", properties: { total: { type: "integer" }, average: { type: "number" }, positive: { type: "integer" }, critical: { type: "integer" }, nps: { type: "object", nullable: true, properties: { value: { type: "integer" }, promoters: { type: "integer" }, passives: { type: "integer" }, detractors: { type: "integer" } } }, ratings: { type: "array", items: { type: "object" } }, trend: { type: "array", items: { type: "object" } }, npsTrend: { type: "array", items: { type: "object" } }, trendUnit: { type: "string", enum: ["dia", "semana"] }, types: { type: "array", items: { type: "object" } }, statuses: { type: "array", items: { type: "object" } }, bySector: { type: "array", items: { type: "object" } }, byShift: { type: "array", items: { type: "object" } }, bestSectors: { type: "array", items: { type: "object" } }, attentionSectors: { type: "array", items: { type: "object" } } } },
    Relatorio: { type: "object", properties: { title: { type: "string" }, periodLabel: { type: "string" }, sectorsLabel: { type: "string" }, shiftLabel: { type: "string" }, attendanceLabel: { type: "string" }, generatedBy: { type: "object", properties: { name: { type: "string" }, role: { type: "string" }, roleLabel: { type: "string" } } }, generatedAtLocal: { type: "string" }, timezone: { type: "string" }, current: { type: "object" }, previous: { type: "object", nullable: true }, bySector: { type: "array", items: { type: "object" } }, byShift: { type: "array", items: { type: "object" } } } },
    Configuracoes: { type: "object", properties: { timezone: { type: "string", example: "America/Sao_Paulo" }, shifts: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, start: { type: "string", example: "06:00" } } } }, professional: { type: "object", properties: { enabled: { type: "boolean" } } }, attendance: { type: "object", properties: { enabled: { type: "boolean" }, options: { type: "array", items: { type: "string" } } } } } },
    ConfiguracoesInput: { type: "object", properties: { timezone: { type: "string" }, shifts: { type: "array", items: { type: "object", required: ["label", "start"], properties: { id: { type: "string" }, label: { type: "string" }, start: { type: "string", example: "06:00" } } } }, professional: { type: "object", properties: { enabled: { type: "boolean" } } }, attendance: { type: "object", properties: { enabled: { type: "boolean" } } } } },
    Termo: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, active: { type: "boolean" }, version: { type: "integer" } } },
    TermoInput: { type: "object", properties: { text: { type: "string" }, active: { type: "boolean" } } },
    Profissional: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, active: { type: "boolean" }, sectorSlugs: { type: "array", items: { type: "string" } }, usage: { type: "integer" } } },
    ProfissionalInput: { type: "object", properties: { name: { type: "string", minLength: 2, maxLength: 80 }, active: { type: "boolean" }, sectorSlugs: { type: "array", items: { type: "string" } } } },
    Auditoria: { type: "object", properties: { id: { type: "integer" }, user: { type: "string" }, action: { type: "string" }, target: { type: "string" }, createdAt: { type: "string", format: "date-time" } } },
  };

  return {
    openapi: "3.0.3",
    info: {
      title: "HospyTalk API",
      version: "1.5.0",
      description: [
        "API do **HospyTalk** · Sistema de Experiência e Satisfação do Paciente (projeto acadêmico, Fundação Hospitalar Dr. Oswaldo Diesel). Todos os dados de demonstração são fictícios.",
        "### Como autenticar",
        "1. Em **Autenticação → POST /api/login**, informe e-mail e senha de um usuário e execute (*Try it out*).",
        "2. Copie o valor de `token` da resposta.",
        "3. Clique em **Authorize**, cole **apenas o token** (o Swagger acrescenta `Bearer`) e confirme.",
        "4. As rotas com cadeado passam a enviar `Authorization: Bearer <token>`. O token vale 12 horas; token ausente ou expirado devolve `401`.",
        "Fora do Swagger, envie o cabeçalho `Authorization: Bearer <token>` em cada requisição protegida.",
        "### Perfis",
        "`SUPER_ADMIN` (Admin Total), `OUVIDORIA` e `ADMIN_SETOR` (Gestor de Setor). As permissões são conferidas no servidor: `403` quando o perfil não pode executar a ação.",
        "### Regras importantes",
        "- A **pergunta geral** (nota de 1 a 10) é obrigatória em toda pesquisa, é sempre a última e não pode ser removida, desativada nem tornada opcional.",
        "- Perguntas específicas pertencem a **um único setor**; não há perguntas compartilhadas.",
        "- Telefone do paciente só é devolvido para Ouvidoria e Admin Total.",
        "- Respostas de erro têm o formato `{ \"error\": \"mensagem\" }`.",
      ].join("\n"),
    },
    servers: [{ url: "/", description: "Servidor atual (local ou publicado)" }],
    tags: [
      { name: "Autenticação", description: "Login e dados do usuário logado." },
      { name: "Pesquisa pública", description: "Rotas sem login usadas pelo paciente (QR Code)." },
      { name: "Painel público", description: "Indicadores agregados para a TV." },
      { name: "Indicadores e relatórios", description: "Dashboard, relatórios (JSON, PDF, Excel) e exportação CSV." },
      { name: "Ouvidoria", description: "Manifestações, status, providências e histórico." },
      { name: "Perguntas", description: "Pergunta geral e perguntas específicas por setor." },
      { name: "Configurações", description: "Expedientes, termos, recursos opcionais e auditoria." },
      { name: "Setores e usuários", description: "Cadastro de setores e usuários (Admin Total)." },
    ],
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "Token assinado", description: "Token obtido em `POST /api/login`. Cole apenas o token." } },
      schemas,
    },
  };
}
module.exports = { buildSpec };
