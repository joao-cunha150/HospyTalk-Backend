# Decisões de produto

1. Rostinhos de 1 a 5 são a primeira e única etapa obrigatória: entendimento rápido.
2. Notas 1/2 destacam Ouvidoria, detalhe opcional e retorno opcional: acolhimento sem obrigar identificação.
3. Notas 4/5 recebem agradecimento e convite a elogio: preserva reconhecimento.
4. Equipe é contexto de setor + data + turno da escala, nunca responsabilização individual automática.
5. LGPD: sem nome/CPF; telefone é opcional e somente Ouvidoria/Super Admin o veem; TV é agregada.
6. QR Code/link é prioritário pela privacidade e baixo custo; tablets seguem suportados.

7. A pergunta geral é global, obrigatória e usa escala 1–10; o Admin Total a configura e gestores só a consultam.
8. Direito de imagem é consentimento separado, nunca pré-marcado e opcional; o paciente pode consultar texto ou metadados do arquivo antes de enviar.

## Decisões da versão 1.2 (pendentes de confirmação pelo hospital)

9. **Expediente:** calculado pelo horário do envio da avaliação, no fuso do hospital: Manhã (06h), Tarde (12h) e Noite (18h); madrugada conta como Noite. Horários e nomes são configuráveis. *Confirmar:* limites de cada expediente e se o expediente deve ser o do envio ou perguntado ao paciente (hoje, o do envio).
10. **Relatórios:** o expediente é sempre informado (o selecionado ou "Todos os expedientes", com comparativo). Quem gerou e quando vêm do servidor. *Confirmar:* se o hospital exige escolher um único expediente em cada relatório.
11. **Profissional responsável:** recurso opcional, desligado, nunca obrigatório, sem cadastros prévios, visível só para Ouvidoria e Admin Total e sem ranking (coerente com a decisão 4). *Confirmar:* necessidade real, base legal (LGPD) e comunicação interna antes de ativar.
12. **Ouvidoria:** vê apenas Ouvidoria, Relatórios e Meu perfil; sem dashboard nem painel público. Pode registrar resposta ao paciente, observação interna e encerrar. *Confirmar:* se a Ouvidoria precisa do dashboard.
13. **Perguntas (revisada duas vezes na 1.5):** perguntas compartilhadas foram removidas (um gestor nunca altera pergunta de outro setor). **Versão atual:** o Admin Total edita a pergunta geral **e também administra as perguntas específicas de qualquer setor**; o Gestor administra somente as do próprio setor e vê a geral em somente leitura. (A versão anterior desta decisão limitava o Admin Total à pergunta geral; foi alterada a pedido da dupla para permitir cadastrar as perguntas de cada setor.) Respostas antigas guardam o *snapshot* da pergunta.
14. **Exclusão de pergunta:** com respostas, é arquivada (histórico preservado); sem respostas, é removida.


## Decisões da versão 1.5
15. **Escala:** a pergunta geral continua de 1 a 10, obrigatória e sempre a última. **Satisfação** = média ÷ 10; **NPS** derivado da mesma nota (9–10 promotores, 7–8 neutros, 1–6 detratores). Não há pergunta de recomendação separada (decisão para manter a pesquisa curta). *Confirmar* se o hospital prefere NPS 0–10 próprio.
16. **Ouvidoria:** status Nova, Em análise, Em andamento, Respondida e Concluída; concluir exige providência ou justificativa; o histórico guarda status, providências, respostas e observações com autor e horário.
17. **Tipo de atendimento:** pergunta opcional na última etapa, com catálogo fixo e liga/desliga em Configurações; serve de filtro. *Confirmar* as opções com o hospital.
18. **Identidade:** logotipo oficial da FHDOD usado sem alteração, com aviso de projeto acadêmico (sem adoção oficial).
19. **Armazenamento:** arquivo JSON com gravação atômica; a árvore com PostgreSQL (1.4.0 em Downloads) foi descartada para manter Node puro, sem dependências.
20. **Pergunta geral inalterável quanto à obrigatoriedade:** é sempre ativa, obrigatória e de 1 a 10; nem o Admin Total desativa ou a torna opcional (o campo "Pergunta ativa" foi retirado). Garantido no servidor, na migração dos dados e nos testes.
21. **Perguntas específicas:** títulos não se repetem dentro do mesmo setor (o mesmo texto em outro setor é outra pergunta); só campos permitidos são aceitos; o tipo não muda depois de respondida. *Confirmar* com o hospital o catálogo inicial de perguntas por setor.
22. **Documentação da API:** Swagger UI servido pelo próprio sistema em `/api-docs`, com arquivos estáticos locais (Apache-2.0) e sem dependência npm, para funcionar no Render sem CDN. A página é pública; os dados seguem protegidos por token e perfil.
23. **Perguntas flexíveis (personalização pelo hospital):** o Admin Total (qualquer setor) e o Gestor (só o próprio setor) criam quantas perguntas quiserem, pela interface, sem alterar código. Formatos: nota de 1 a 10, nota de 1 a 5 (carinhas ou números), sim ou não, escolha única, múltipla escolha e resposta escrita; nas escolhas, de 2 a 12 alternativas editáveis e ordenáveis. Cada pergunta é obrigatória ou opcional, pode ser ativada, desativada e reordenada, e pertence a **um único setor** (não há perguntas compartilhadas). *Decisão:* manter um conjunto fechado de formatos, para que todos tenham análise definida nos relatórios; formatos novos exigiriam evolução do sistema.
24. **A pergunta geral é separada e inalterável quanto às regras:** sempre ativa, obrigatória, de 1 a 10 e **última** da pesquisa, em todos os setores; as perguntas personalizadas aparecem antes dela. Continua sendo a única fonte da satisfação e do NPS (decisão 15). Só o Admin Total edita seu texto e limites.
25. **Perguntas com respostas preservam o histórico:** depois de respondida, a pergunta não muda de formato nem perde alternativas usadas (só se acrescentam novas); excluir uma pergunta com respostas a **arquiva** (e pode ser restaurada); sem respostas, a exclusão é definitiva. Cada resposta guarda o *snapshot* da pergunta da época, e os relatórios usam esse snapshot.
26. **Relatórios reconhecem cada formato, sem inventar indicadores:** notas têm média e distribuição; sim/não e escolhas têm distribuição por alternativa (na múltipla escolha, percentual sobre quem respondeu); texto é listado e **nunca vira nota**. Não há NPS nem satisfação por pergunta específica: esses indicadores vêm só da pergunta geral. O PDF traz só a contagem das respostas escritas; o texto completo fica na tela e no Excel. Endpoint: `GET /api/question-results`.
27. **Validação das respostas no servidor por formato:** nota dentro da escala, Sim/Não exatos, alternativa existente, lista sem repetição e texto de até 1000 caracteres; resposta em branco conta como não respondida. *Confirmar* com o hospital os limites (12 alternativas, 1000 caracteres) e o catálogo inicial de perguntas por setor.
