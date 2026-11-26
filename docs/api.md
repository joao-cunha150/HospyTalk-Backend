# Referência da API

> **Documentação interativa:** `/api-docs` (Swagger UI) e `/api-docs/openapi.json`. Esta página é um resumo.

Todas as respostas são JSON (exceto o CSV, o PDF e o Excel). Rotas autenticadas exigem `Authorization: Bearer <token>`; sem token válido retornam `401`. Erros trazem `{ "error": "mensagem" }`.

## Públicas
| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/sectors` | Setores ativos |
| GET | `/api/survey?sector=slug` | Perguntas (do setor → **geral, sempre a última**), aviso de privacidade, termo de imagem, `attendance` (`enabled` + opções) e `professional` (`enabled` + opções do setor) |
| POST | `/api/responses` | Envia uma resposta (`sectorSlug`, `privacy`, `answers[]`, opcionais: `anonymous`, `phone`, `manifestationType` = `reclamacao \| elogio \| sugestao \| solicitacao`, `message`, `imageConsent`, `professionalId`, `attendanceType`). O expediente é calculado pelo servidor; valores inválidos de tipo são ignorados. Limitada por IP (429) |
| POST | `/api/login` | `{email, password}` → `{token, user}`. Bloqueia após 8 falhas (429) |
| GET | `/api/blackboard` | Indicadores agregados para a TV Wall |

## Autenticadas
Filtros aceitos em `dashboard`, `manifestations`, `export` e `report`: `sector`, `shift` (id do expediente), `attendance` (tipo de atendimento), `team`, `type` (classificação), `status`, `search` (texto da mensagem), `from` e `to` (`AAAA-MM-DD`, no **fuso do hospital**). Gestores de Setor só enxergam seus setores.

| Método | Rota | Perfis | Descrição |
|---|---|---|---|
| GET | `/api/dashboard` | Admin Total, Gestor (**Ouvidoria: 403**) | Totais, notas, `nps`, `npsTrend`, `trend` (`trendUnit`: dia ou semana), `types`, `statuses`, `bestSectors`, `attentionSectors` e quebras por setor/expediente/equipe |
| GET | `/api/report.pdf` · `/api/report.xlsx` | todos (escopo do perfil) | O mesmo relatório em PDF ou Excel, gerados pelo servidor (auditados) |
| GET | `/api/report` | todos | Resumo do período, **período anterior equivalente**, NPS por setor e **expediente**. Inclui `generatedBy` (quem gerou), `generatedAt`/`generatedAtLocal`/`timezone`, `shift`/`shiftLabel` ("Todos os expedientes" sem filtro) e `shifts`. `shift` inválido → 400 |
| GET | `/api/manifestations` | todos | Lista; telefone e observações só para Ouvidoria/Admin Total |
| PATCH | `/api/manifestations/:id` | Ouvidoria, Admin Total | `{status?: novo \| em análise \| em andamento \| respondida \| concluída, action?, reply?, note?}`: `action` = providência/justificativa; `reply` = resposta ao paciente (sem status, passa a *respondida*); `note` = observação interna. Tudo entra no histórico (`kind`: status, providência, resposta, observação). **`concluída` exige `action`/`reply` (agora ou antes) ou responde 400** |
| GET | `/api/export` | todos | CSV com data/hora no fuso do hospital, Expediente, Expediente do relatório, Gerado por e Gerado em; colunas Telefone e Profissional só para Ouvidoria/Admin Total. Registra auditoria |
| GET | `/api/me` | todos | Perfil do usuário logado |
| PATCH | `/api/me/password` | todos | `{current, next}` (mínimo 8 caracteres) |
| GET/PATCH | `/api/questions/general` | GET todos, PATCH Admin Total | Pergunta geral (1 a 10): sempre ativa, obrigatória e última; o PATCH ignora tentativas de desativá-la ou torná-la opcional |
| GET | `/api/questions/:setor` | **Admin Total (qualquer setor)** e Gestor do setor | Perguntas específicas (`usage` = nº de respostas) |
| POST | `/api/questions/:setor` | **Admin Total (qualquer setor)** e Gestor do setor | Cria uma pergunta do setor (campos por formato em *Perguntas: formatos e respostas*, abaixo). Título repetido no setor, formato inválido ou alternativas inválidas → 400. Gestor de outro setor e Ouvidoria: **403**; setor inexistente: 404 |
| PATCH/DELETE | `/api/questions/:setor/:id` | **Admin Total (qualquer setor)** e Gestor do setor | Edita (inclusive `active: true/false`; `{restore: true}` restaura uma pergunta arquivada, e perguntas arquivadas não podem ser editadas antes) / exclui. Só campos permitidos; tipo de pergunta já respondida não muda (400). **DELETE**: com respostas → `200 {mode:"archived"}` (arquivada); sem respostas → `204` (removida) |
| GET | `/api/question-results` | todos (escopo do perfil) | **Resultados por pergunta**, agrupados por setor, com os mesmos filtros do dashboard (`sector`, `shift`, `attendance`, `team`, `type`, `status`, `search`, `from`, `to`). Ver formato abaixo |
| PUT | `/api/question-order/:setor` | **Admin Total (qualquer setor)** e Gestor do setor | `{ids:[...]}` define a ordem |
| GET | `/api/settings` | todos | Fuso e expedientes configurados |
| PUT | `/api/admin/settings` | Admin Total | `{timezone?, shifts?:[{id?,label,start:"HH:MM"}], professional?:{enabled}, attendance?:{enabled}}`. Expediente com avaliações não pode ser removido |
| GET/POST | `/api/admin/professionals` | Admin Total | Catálogo de profissionais (vazio por padrão) |
| PATCH/DELETE | `/api/admin/professionals/:id` | Admin Total | Edita / remove (arquiva se já foi informado em avaliações) |
| GET/POST | `/api/admin/sectors` | Admin Total | Setores |
| PATCH/DELETE | `/api/admin/sectors/:slug` | Admin Total | Edita / desativa |
| GET/PUT | `/api/admin/terms[/:setor]` | Admin Total | Aviso de privacidade (global ou por setor), com versão |
| GET/PUT | `/api/admin/image-terms[/:setor]` | Admin Total | Termo de uso de imagem |
| GET/POST | `/api/admin/users` | Admin Total | Lista (sem senhas) / cria |
| PATCH | `/api/admin/users/:id` | Admin Total | Edita perfil, setores, status, senha |
| GET | `/api/admin/audit` | Admin Total | Últimas 100 alterações |

### Hospedagem separada do frontend (CORS) e rota de saúde
- `GET /health` (pública, sem dados): `{"app":"HospyTalk API","status":"ok","version":"…","docs":"/api-docs"}`. Serve de health check. Também existe no modo único. No modo só API (`SERVE_FRONTEND=0`), `GET /` devolve o mesmo JSON e qualquer outra rota fora de `/api` e `/api-docs` responde `404`.
- **CORS:** só as origens listadas em `CORS_ORIGINS` (vírgula, sem barra final) recebem `Access-Control-Allow-Origin`, `Vary: Origin` e `Access-Control-Expose-Headers: Content-Disposition`. O pré-voo `OPTIONS` (com `Origin`) responde `204` com `Allow-Methods: GET,POST,PUT,PATCH,DELETE,OPTIONS`, `Allow-Headers: Authorization,Content-Type` e `Max-Age`; origem não listada recebe `403`. Não há `Allow-Credentials`: o token vai no cabeçalho `Authorization`, sem cookies. CORS **não** substitui a autenticação (rotas protegidas continuam `401` sem token). Sem `CORS_ORIGINS`, nenhum cabeçalho CORS é enviado.

### Perguntas: formatos e respostas
Cada pergunta específica pertence a **um único setor**. O formato é o campo `type`:

| Formato | `type` | Campos específicos | Valor da resposta (`answers[].value`) |
|---|---|---|---|
| Nota de 1 a 10 | `numeric` | `scaleMax: 10` (padrão ao criar) | inteiro de 1 a 10 |
| Nota de 1 a 5 (números) | `numeric` | `scaleMax: 5` | inteiro de 1 a 5 |
| Nota de 1 a 5 (carinhas) | `faces` | — (escala fixa em 5) | inteiro de 1 a 5 |
| Sim ou não | `yesno` | — | `"Sim"` ou `"Não"` |
| Escolha única | `choice` | `options` (2 a 12 alternativas) | uma das alternativas (texto) |
| Múltipla escolha | `multiple` | `options` (2 a 12 alternativas) | lista de alternativas, sem repetição |
| Resposta escrita | `text` | — | texto de até 1000 caracteres |

Campos comuns: `title` (até 200 caracteres), `helpText` (até 300), `required`, `active`, `order`. `options` só vale em `choice` e `multiple` (nos demais formatos é descartado); alternativas não podem se repetir (sem distinguir maiúsculas), têm até 80 caracteres e `scaleMax` só aceita 5 ou 10. O servidor aceita **somente** esses campos (`id`, `usage` etc. enviados pelo cliente são ignorados) e o `id` gerado nunca é `general`.

- **Validação das respostas** (`POST /api/responses`): cada resposta é conferida pelo formato da pergunta; valor inválido → `400 "Resposta inválida em: <pergunta>"`. Resposta vazia (em branco, `[]`) conta como sem resposta e só é aceita em pergunta opcional; pergunta obrigatória sem resposta → `400 "Responda: <pergunta>"`. Ids de perguntas que não pertencem à pesquisa do setor são ignorados.
- **Pergunta geral:** sempre presente, obrigatória, de 1 a 10 e **última** em todas as pesquisas; sem a resposta (ou com valor fora de 1–10) a resposta inteira é recusada (400). `PATCH /api/questions/general` ignora tentativas de desativá-la, torná-la opcional ou mudar tipo, escala e id; não existe rota para removê-la.
- **Permissões** (sempre no servidor): Admin Total e Gestor do setor administram as perguntas específicas (Admin Total, qualquer setor; Gestor, só o próprio, 403 nos demais); Ouvidoria recebe 403; só o Admin Total edita a pergunta geral.
- **Com respostas gravadas** a pergunta não muda de `type` nem de `scaleMax`, e alternativas já existentes não podem ser removidas ou renomeadas (400); é possível editar texto, orientação, obrigatoriedade e ordem e **acrescentar** alternativas. `DELETE`: sem respostas → `204` (removida); com respostas → `200 {"mode":"archived","responses":N}` (arquivada: `active:false` e `deletedAt` preenchido). `GET /api/questions/:setor` devolve também as arquivadas, com `usage`.

### Resultados por pergunta (`GET /api/question-results`)
Devolve `{ sectors: [{ slug, name, questions: [...] }] }`, só com perguntas que têm respostas no filtro e **sem misturar setores**. Respeita o escopo do perfil (o Gestor só recebe os próprios setores). Usa o *snapshot* gravado em cada resposta, então perguntas editadas, desativadas ou arquivadas continuam ligadas ao histórico (`status`: `ativa`, `inativa`, `arquivada` ou `removida`; `title` e formato são os da época). A pergunta geral não entra aqui: ela alimenta o dashboard e o NPS. Cada pergunta traz `id`, `title`, `type`, `typeLabel`, `status`, `answered` e, conforme o formato:

| Formato | Campos |
|---|---|
| Notas (`numeric`, `faces`) | `average` e `distribution` (uma entrada por nota, com `count` e `percent`) |
| `yesno` | `distribution` com Sim e Não (`count`, `percent`) |
| `choice` | `distribution` por alternativa (`percent` sobre quem respondeu) |
| `multiple` | `distribution` por alternativa (`percent` sobre quem respondeu, pois cada pessoa pode marcar várias) e `selections` (total de marcações) |
| `text` | `texts` (até 100, mais recentes, com `date`, `shift` e `text`); **sem** `average` nem `distribution`: texto nunca vira nota |

O relatório (`GET /api/report`, `.pdf` e `.xlsx`) usa o mesmo conteúdo (`questionResults`): o PDF traz uma tabela por setor com um resumo de cada pergunta (e só a contagem das respostas escritas) e o Excel traz as planilhas *Perguntas* e *Respostas em texto*.

### Regras de usuários
E-mail único; senha mínima de 8 caracteres; Gestor de Setor exige ao menos um setor; ninguém altera o próprio perfil nem se desativa; sempre resta ao menos um Admin Total ativo.

### Expediente e fuso
O expediente de cada avaliação é definido pelo servidor, no instante do envio, com base nos horários configurados e no fuso do hospital (`America/Sao_Paulo` por padrão ou `HOSPITAL_TZ`). `createdAt` continua em UTC (ISO 8601).
