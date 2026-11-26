# Plano e relatório de testes

Estratégia: testes unitários para turno e nota crítica; integração para criação de resposta, dashboard, RBAC e exportação; checklist funcional em celular/tablet.

Executado: `npm test` valida turnos 08h/14h/22h e classificação 1/2. Checklist manual: abrir URL de setor; enviar nota crítica anônima e com retorno; confirmar card/dashboard; conferir telefone oculto em Gestão; baixar CSV; abrir TV Wall. Limitação: a demonstração usa arquivo local, portanto não valida concorrência ou PostgreSQL real.

## Atualização v1.2
Testes automáticos (`npm test`, 21 casos, banco temporário): limites de expediente e madrugada, dia local × UTC, validações das configurações, expediente gravado pelo servidor e filtro no dashboard, identificação do relatório e do CSV, perfil Ouvidoria (dashboard bloqueado, relatório, resposta e encerramento), profissional (desligado, opcional, visibilidade por perfil, arquivamento), perguntas compartilhadas (escopo, ordem, obrigatoriedade) e exclusão com e sem respostas. Testes de navegador (Chromium, com CSP ligada) cobriram os três perfis, as páginas novas e o celular (375 px).


## Atualização v1.5
`npm test`: 47 testes (39 de integração do backend + 6 do frontend + 2 de regras; servidor real em porta de teste, arquivo de dados temporário). Novos: perguntas por perfil (Admin Total 403 ao criar pergunta de setor; gestor 403 em outro setor e na pergunta geral; geral sempre última, 1–10 e obrigatória), migração de dados antigos (pergunta compartilhada removida sem quebrar o snapshot; "resolvida" → "concluída"), Ouvidoria (concluir exige providência, histórico, responder sem escolher status), relatórios (PDF com tabela xref válida, Excel com identificação, telefone ausente para gestor, CSV com identificação), dashboard (NPS, evolução, classificação, rankings; painel público sem dados pessoais) e tipo de atendimento (opcional, validado, filtro, desligável).

Verificação manual no Chrome (1366 px e 390 px) com os três perfis: login, dashboard, Ouvidoria, Perguntas, Relatórios, Setores, Configurações, Usuários, Meu perfil, pesquisa completa com nota baixa e telefone, TV clara e escura. Sem rolagem horizontal e sem erros no console. Não testado: Safari/iPhone reais, leitores de tela, abertura do `.xlsx` no Excel e do PDF em todos os leitores.

### Atualização (perguntas e Swagger)
4 testes novos e 2 atualizados (total de 32): pergunta geral (todas as pesquisas terminam nela; tentativas de desativar, tornar opcional, mudar tipo/escala ou id são ignoradas; respostas sem a geral ou com valor fora de 1–10 recebem 400; setor "general" e id reservado recusados), perguntas por setor (Admin Total e Gestor administram; aparecem só no setor dono; duplicados recusados; ativar/desativar; obrigatória exige resposta; arquivamento; só campos permitidos), migração (geral desativada em dados antigos volta a ser ativa e obrigatória) e Swagger (`/api-docs` e arquivos locais sem recurso externo, especificação válida, sem segredos, **cada uma das 43 operações documentadas existe e responde com código documentado**). Os dois testes antigos de permissão de perguntas foram atualizados para a nova regra (Admin Total pode administrar perguntas de setor; Ouvidoria e gestores de outros setores continuam com 403).
Verificação manual no Chrome: `/api-docs` carrega sem erros de console e a tela *Perguntas por setor* funciona para o Admin Total.
