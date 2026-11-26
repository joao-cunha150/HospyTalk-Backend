# Changelog

## Persistência em PostgreSQL e preparação para produção no Render
- **Nova camada de armazenamento (`src/store.js`):** com `DATABASE_URL`, o PostgreSQL passa a ser a fonte da verdade. Na inicialização o servidor cria a tabela `app_state` (se não existir), carrega o documento do banco para a memória e só então começa a atender; com o banco vazio, grava o `data.json` existente ou os dados de demonstração, sob trava de transação para evitar semeadura dupla. As gravações atualizam a memória na hora e vão ao banco em fila serializada (a última versão vence), com nova tentativa e espera progressiva em caso de falha, e são concluídas antes do desligamento (SIGTERM/SIGINT). Falha de conexão na inicialização encerra o processo com mensagem clara.
- Sem `DATABASE_URL` nada muda: continua o `data.json` com gravação atômica (modo local e de demonstração). `npm start` segue sendo `node server.js`.
- `/health` e a raiz da API informam o modo de armazenamento (`file` ou `postgres`).
- `render.yaml` inclui `DATABASE_URL` (`sync: false`, informada no painel do Render); `.env.example` documenta `DATABASE_URL` e o TLS do banco: `DATABASE_CA_CERT` (ou `_BASE64`/`_FILE`) valida o certificado do provedor (Aiven); o `sslmode` da URL é ignorado porque o `pg` o usaria para sobrescrever a configuração de TLS; `DATABASE_SSL_STRICT` e `DATABASE_SSL` completam o conjunto. Nova dependência: `pg`.

## 1.5.0 — HospyTalk: identidade FHDOD, perguntas por perfil, Ouvidoria completa e relatórios em PDF/Excel
**Atualização (perguntas e Swagger)**
- **Pergunta geral protegida:** obrigatória, de 1 a 10 e sempre a última em todos os setores. Ninguém a remove, desativa ou torna opcional: o servidor força esses campos, a migração corrige dados antigos e respostas sem a geral (ou fora de 1–10) são recusadas com 400. Saiu o campo "Pergunta ativa" da tela.
- **Admin Total também administra as perguntas específicas de qualquer setor** (Perguntas → Perguntas por setor: escolher o setor, adicionar, editar, ativar/desativar, reordenar e excluir). O Gestor continua só no próprio setor (403 nos demais). Revisa a decisão anterior, em que o Admin Total só consultava.
- Perguntas específicas valem só para o setor dono; **sem perguntas compartilhadas e sem títulos duplicados no mesmo setor**; o servidor aceita só os campos permitidos e impede mudar o tipo de pergunta já respondida. O seed traz exemplos para Recepção, Pronto Atendimento e Internação.
- **Swagger UI / OpenAPI em `/api-docs`:** 43 operações documentadas por categoria, com parâmetros, corpo, respostas, erros e instruções de autenticação por token. Arquivos locais (sem CDN, sem dependência npm; Swagger UI 5.36.0, Apache-2.0). Um teste confere que cada rota documentada existe e responde com os códigos descritos, e que a especificação não contém segredos.
- **Perguntas flexíveis:** o Admin Total (qualquer setor) e o Gestor (só o próprio setor) criam quantas perguntas quiserem, escolhendo o formato: nota de 1 a 10, nota de 1 a 5 (carinhas ou números), sim ou não, escolha única, múltipla escolha e resposta escrita. Alternativas editáveis e ordenáveis (2 a 12), obrigatória ou opcional, ativar/desativar, reordenar, excluir (sem respostas) ou arquivar (com respostas) e restaurar, com prévia da pesquisa. O formulário muda conforme o formato.
- **Respostas validadas por formato no servidor** e, com respostas gravadas, formato e alternativas usadas não mudam. **Relatórios, PDF e Excel reconhecem cada formato** (*Resultados por pergunta*: média e distribuição das notas, distribuição por alternativa, texto listado sem virar nota; planilha "Respostas em texto"). Endpoint `GET /api/question-results`; Swagger com exemplos de cada formato, edição, ativação, restauração e arquivamento (44 operações).
- **Preparação para dois repositórios (Fase 1, modo único preservado):** `frontend/config.js` define a URL da API e toda chamada de rede passa por `apiUrl()`; CORS por lista de origens (`CORS_ORIGINS`) com pré-voo e `Content-Disposition` exposto; modo só API (`SERVE_FRONTEND=0`); rota `/health`; Swagger movido para `backend/public/api-docs` (com logo própria e link ao frontend via `FRONTEND_URL`); o backend passou a servir só `index.html`, `config.js`, `css`, `js` e `img` do frontend; `frontend/scripts/dev-server.js` (servidor local) e `build.js` (gera `dist/` com `config.js`, `_redirects` e `_headers` com a CSP da API); `npm run frontend` e `npm run frontend:build`. Verificado no Chrome com os dois separados (login, telas internas, pesquisa, TV, download de PDF, sessão expirada e origem não autorizada bloqueada).
- 47 testes (39 do backend + 6 novos do frontend + 2 de regras; 19 novos desde a 1.5 inicial); dois testes existentes foram atualizados para a regra nova (Admin Total passa a poder administrar perguntas de setor). O servidor de testes eleva o limite de envios públicos e há um teste próprio do limitador (429).

**Identidade e navegação**
- Sistema renomeado para **HospyTalk** (Sistema de Experiência e Satisfação do Paciente), com a **logo oficial da FHDOD** (obtida em fhdod.com.br, sem alterar proporção) e paleta institucional: vermelho, branco, cinza claro e grafite. Variáveis CSS para cor, espaçamento, sombra e foco. Aviso de **projeto acadêmico** (sem adoção oficial pela Fundação).
- Menu lateral por áreas (Visão geral, Pesquisas, Acompanhamento, Administração) com identificação do usuário e **recolhimento do menu**; no celular vira gaveta. Estados de carregamento, mensagens de erro claras e **sessão expirada volta ao login com aviso**.

**Perguntas e permissões (feedback da dupla)**
- **Removidas as perguntas compartilhadas** (aba, rotas `/api/admin/shared-questions`, montagem da pesquisa). Dados antigos são migrados sem perda: a pergunta compartilhada some da pesquisa, mas respostas antigas mantêm o *snapshot*.
- O **Admin Total administra só a pergunta geral** (1–10, obrigatória, sempre a última) e vê as dos setores em somente leitura; o **Gestor administra só as do próprio setor** e vê a geral em somente leitura. Backend: Admin Total recebe 403 ao criar/editar/reordenar pergunta de setor; Gestor recebe 403 em outro setor e na pergunta geral.

**Ouvidoria**
- Tipos: reclamação, elogio, sugestão e **solicitação**. Status: Nova, Em análise, **Em andamento**, Respondida e Concluída (antigo "resolvida" é migrado para "concluída").
- **Concluir exige providência ou justificativa.** Histórico completo (status, providências, respostas, observações), datas de recebimento e atualização, pendentes primeiro e destacadas, busca no texto e filtro por status.

**Dashboard e relatórios**
- Novos indicadores (reclamações, elogios, sugestões, solicitações), **evolução do NPS**, classificação das manifestações e rankings de setores (melhores e em atenção). Evolução agrupada por semana com mais de 31 dias. Filtro por **tipo de atendimento** (pergunta opcional na pesquisa, ligada por padrão).
- **PDF e Excel (.xlsx) gerados pelo servidor, sem dependências**, além de CSV e impressão. Todo relatório traz nome, período, setor, expediente, tipo de atendimento, quem gerou (nome e perfil) e data/horário. Exportações com o token no cabeçalho.

**Setores, TV e pesquisa**
- Setores: gestores associados, edição de nome/descrição (a URL não muda) e **impressão do QR Code** com logo e nome do setor.
- Painel de TV com logo, NPS, tema claro/escuro e atualização automática a cada 5 minutos (sem timers duplicados).
- Pesquisa: marca FHDOD, carinhas em lista vertical no celular, tipo "Solicitação".

**Base técnica**
- Parte da **1.2.0 (JSON puro, sem dependências)**; a árvore com PostgreSQL (1.4.0 em Downloads) **não** foi adotada. Gravação atômica do JSON.
- `render.yaml`, `.env.example` e instruções de publicação; limitação do disco efêmero documentada.
- 47 testes no total (CORS e modo só API, frontend, perguntas por perfil e por formato, migração de dados antigos, Ouvidoria, PDF/Excel/CSV, dashboard, tipo de atendimento, Swagger e limitador de envios).
- **Quebras de compatibilidade:** `/api/admin/shared-questions` e `/api/question-order/shared` removidos; status `resolvida` renomeado; CSV com novas colunas.

## 1.2.0 — Expedientes, relatórios identificados, Ouvidoria e perguntas
- **Expedientes** (Manhã/Tarde/Noite, configuráveis) gravados em cada avaliação, com filtro no dashboard, na Ouvidoria e nos relatórios e comparativo entre expedientes. Fuso do hospital configurável (padrão America/Sao_Paulo).
- **Correção de datas:** dia, período e expediente passam a usar o fuso do hospital (antes: fuso do servidor/UTC; a madrugada contava como manhã e avaliações após 21h caíam no dia seguinte). Os atalhos de período ("7/30/90 dias") também usavam UTC no navegador. Dados antigos não foram alterados.
- **Relatórios** identificam expediente, quem gerou e data/horário da geração (tela, impressão e CSV); o CSV passou a ter data/hora local e as colunas Expediente, Gerado por e Gerado em.
- **Profissional responsável:** recurso opcional preparado e desligado (sem cadastros fictícios, nunca obrigatório, visível só para Ouvidoria/Admin Total).
- **Ouvidoria:** menu reduzido (Ouvidoria, Relatórios, Meu perfil), abertura direta nas manifestações, bloqueio do dashboard também no backend, resposta ao paciente separada da observação interna.
- **Perguntas:** página única (Geral, Compartilhadas, Específicas do setor), perguntas compartilhadas por setor, ordenação, validação de múltipla escolha e exclusão que arquiva quando há respostas. *Setores* não foi alterado.

## 1.1.0 — Reformulação visual e novas páginas
**Interface**
- Nova identidade visual (azul, branco e verde-petróleo) em todas as telas; `style.css` e `app.js` legados removidos e código reorganizado em `css/` e `js/`.
- Pesquisa do paciente redesenhada (passo a passo, barra de progresso, carinhas em SVG, escala 1–10, acolhimento em nota baixa com telefone opcional) e **modo quiosque**.
- Dashboard com NPS, satisfação, pontos de atenção, filtro por período e comparação com o período anterior.
- Novas páginas: **Ouvidoria**, **Relatórios** (CSV e impressão/PDF), **Configurações** (termos e auditoria), **Usuários** e **Meu perfil**. Setores, perguntas e pergunta geral refeitos (modais no lugar de `prompt()`).
- TV Wall redesenhada, com nova tentativa automática em caso de falha.
- Páginas internas com `#hash`: botão Voltar e recarregar funcionam.
- QR Code gerado localmente.

**Correções**
- Rótulos "/5" corrigidos para a escala real 1–10; "Exportar CSV" agora funciona; pesquisa passa a registrar tipo de manifestação e telefone; falha de rede não derruba mais a sessão.

**Backend (somente adições compatíveis, exceto segurança)**
- Token assinado, senhas com hash (migração automática no login), limitador de tentativas, cabeçalhos de segurança/CSP, limite de corpo de requisição, telefone oculto para quem não deve ver.
- Novos endpoints: `/api/export`, `/api/report`, `/api/me`, `/api/me/password`, `PATCH /api/manifestations/:id`, `/api/admin/users`, `/api/admin/audit`; filtros `from`/`to`.
- Correção: gestor sem setores atribuídos não vê mais todos os dados.
- Seed com 120 respostas na escala 1–10; senha de demonstração não é mais fixa no código.
- `schema.sql` alinhado à escala 1–10 (referência, não usado no modo arquivo).

## Organização para publicação
- Módulos movidos para `src/` e `schema.sql` para `database/`; sem mudança de comportamento.
- Removidas as instruções internas de desenvolvimento.
