# HospyTalk · Backend

API, autenticação, regras de negócio e armazenamento do **HospyTalk** (Sistema de Experiência e Satisfação do Paciente) para a **Fundação Hospitalar Dr. Oswaldo Diesel (FHDOD)**. Node.js **puro**, sem dependências npm, sem banco externo (dados em arquivo JSON).

> **Projeto acadêmico.** Não representa adoção oficial pela FHDOD. Todos os dados de demonstração são fictícios.

A interface está em outro repositório: **HospyTalk-Frontend**. Este repositório é **só a API** (e a documentação Swagger).

## Instalação e banco de dados
Requer Node.js 18+. A única dependência é `pg` (`npm install`), usada só com `DATABASE_URL`. Sem ela, os dados ficam em `data.json`, criado automaticamente na primeira execução com dados fictícios. Com `DATABASE_URL` (PostgreSQL), os dados ficam no banco (tabela `app_state`, criada automaticamente) e sobrevivem a reinícios e deploys. O modelo relacional de referência está em `database/schema.sql`. Variáveis de ambiente: copie `.env.example` como guia (o servidor lê o ambiente do sistema; nunca versione o `.env`).

## Executar
```powershell
$env:SEED_PASSWORD='Demo#2026'; $env:CORS_ORIGINS='http://localhost:5173'; npm start   # http://localhost:3000
npm test        # 39 testes de integração + 2 de regras (arquivo temporário, nunca tocam em data.json)
npm run seed    # recria os dados de demonstração (sobrescreve data.json!)
```
Na primeira execução `data.json` é criado com dados fictícios (6 setores, avaliações e manifestações). Sem `SEED_PASSWORD`, a senha é aleatória e aparece uma única vez no terminal.

| E-mail de demonstração | Perfil |
|---|---|
| `admin@voz.local` | Admin Total |
| `ouvidoria@voz.local` | Ouvidoria |
| `gestao@voz.local` | Gestor de Pronto Atendimento e Internação |
| `setor@voz.local` | Gestor de Recepção |

## Documentação interativa (Swagger)
`/api-docs` (local: <http://localhost:3000/api-docs>) e `/api-docs/openapi.json`. Fonte: `src/openapi.js`; arquivos do Swagger UI em `public/api-docs/` (Apache-2.0, sem CDN). Um teste garante que cada rota documentada existe. Também: [docs/api.md](docs/api.md).

## Variáveis de ambiente
| Variável | Uso |
|---|---|
| `PORT` | Porta (o Render define; padrão 3000) |
| `JWT_SECRET` | Texto longo aleatório (16+) que assina os tokens |
| `SEED_PASSWORD` | Senha dos usuários de demonstração |
| `TRUST_PROXY=1` | Atrás de proxy (Render) |
| `CORS_ORIGINS` | Origens do frontend autorizadas (vírgula, sem barra final). Sem ela nenhuma origem externa é liberada |
| `FRONTEND_URL` | Endereço do frontend (link do Swagger) |
| `SERVE_FRONTEND` | `0` (padrão deste repositório): só API |
| `DATA_FILE`, `HOSPITAL_TZ`, `HOSPITAL_NAME`, `RATE_RESPONSES` | Opcionais |

`GET /health` responde `{"status":"ok",…}` (health check). O token de sessão vai em `Authorization: Bearer` (sem cookies); CORS não substitui a autenticação.

## Estrutura
```
server.js            ponto de entrada: rotas, regras de negócio e CORS
seed.js              dados de demonstração (npm run seed)
src/                 auth (token, senhas, limitador) · questions · report (PDF/Excel) · pdf · xlsx · time · openapi
database/schema.sql  referência do modelo relacional (não usado no modo arquivo JSON)
public/api-docs/     Swagger UI (sem CDN)
tests/               testes de integração e de regras
docs/                API, arquitetura, modelo de dados, segurança, decisões de produto, requisitos, testes
.env.example         variáveis de ambiente (valores fictícios)
```
Sem `JWT_SECRET`, o servidor gera um `.jwt_secret` local na raiz (ignorado pelo Git). Em produção, defina `JWT_SECRET` por variável de ambiente.

## Regras principais (resumo; detalhes em docs/)
- **Pergunta geral** (1 a 10): obrigatória, ativa e sempre a última; só o Admin Total a edita. NPS e satisfação vêm dela.
- **Perguntas específicas** por setor, em seis formatos (nota 1–10, nota 1–5, sim/não, escolha única, múltipla escolha, texto); Admin Total em qualquer setor, Gestor só no próprio. Respostas validadas por formato; pergunta respondida é arquivada, não apagada.
- **Ouvidoria**: cinco status; concluir exige providência. **LGPD**: sem nome/CPF; telefone só para Ouvidoria e Admin Total.
- **Relatórios** (tela, PDF, Excel, CSV) com identificação obrigatória e *Resultados por pergunta* (`GET /api/question-results`).
- Permissões sempre no servidor. Gravação do JSON atômica.

## Publicar no Render (plano gratuito)
`render.yaml` cria o Web Service (health check em `/health`). Informe `SEED_PASSWORD`, `CORS_ORIGINS` e `FRONTEND_URL` (endereço do frontend publicado); `JWT_SECRET` é gerado e `TRUST_PROXY=1` já vem configurado.

> **Limitação:** o disco do plano gratuito é **efêmero**. Reinício, suspensão por inatividade e novo deploy apagam `data.json`, recriado com dados fictícios. Para persistir, defina `DATABASE_URL` com um PostgreSQL (ex.: Neon ou Supabase, plano gratuito).

## Limitações
Armazenamento em arquivo JSON (uma instância); NPS derivado da nota 1–10; sem afirmação de conformidade integral com a LGPD (exige avaliação jurídica); expedientes, retenção de dados e textos jurídicos dependem de confirmação do hospital.
