# Segurança e nuvem

Hospede frontend/API em HTTPS, PostgreSQL privado com backup e rotação, e segredos em cofre/variáveis de ambiente (nunca Git). Aplique rate limit, CORS restritivo, headers, logs sem telefone, RBAC e auditoria. Telefones são dados pessoais: minimização, finalidade de Ouvidoria, acesso controlado, retenção definida e canal para direitos LGPD. TV Wall usa endpoint agregado isolado.

## Estado atual (1.1.0)
Implementado: token assinado com expiração, senhas com scrypt, limitador de tentativas, CSP e demais cabeçalhos, autorização por perfil e setor no servidor, auditoria de alterações. Recomendado antes de publicar: HTTPS obrigatório, `JWT_SECRET` definido no ambiente, backups do armazenamento e, se necessário, migração para PostgreSQL com `database/schema.sql`.

## Estado atual (1.5.0) e publicação no Render
- **Implementado:** token assinado (HMAC-SHA256, 12 h) com retorno ao login quando expira; senhas com scrypt; limitadores de login e de envio público; CSP restrita e demais cabeçalhos; permissões por perfil e setor **no servidor** (Admin Total 403 em perguntas de setor, gestor 403 em outro setor e na pergunta geral, Ouvidoria 403 no dashboard); telefone só para Ouvidoria e Admin Total (removido do PDF, do Excel e do CSV dos demais); painel público só com agregados; auditoria de alterações e exportações; gravação atômica do JSON.
- **Render (plano gratuito):** variáveis `SEED_PASSWORD` (informada na criação), `JWT_SECRET` (gerada) e `TRUST_PROXY=1`. O serviço usa `process.env.PORT` e **não precisa de banco externo**.
- **Limitação:** o disco do plano gratuito é **efêmero**. Reinício, suspensão por inatividade e novo deploy apagam `data.json`, que é recriado com dados fictícios. Não prometemos persistência. Uso real exige disco persistente ou banco de dados (com backup) e HTTPS (o Render já fornece).
- **Pendências para uso real:** avaliação jurídica (LGPD), política de retenção, backup, monitoramento e revisão de segurança independente.

### Swagger (`/api-docs`)
Página pública com arquivos estáticos locais, sem CDN, compatível com a CSP (`default-src 'self'`). A especificação traz só exemplos fictícios (sem senhas, tokens ou dados de pacientes). Os endpoints continuam exigindo token e perfil; o token digitado em *Authorize* não é gravado no navegador depois que a página é fechada.
