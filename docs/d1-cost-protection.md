# Proteção contra repetição do custo de rankings no D1

Em 12/09/2026, os rankings públicos responderam por **99,74% das linhas lidas no ciclo** e geraram **US$ 194,91 de excedente**. Recalcular o ranking a cada visita multiplicava a leitura do histórico pelo tráfego. A métrica a acompanhar é **Rows Read** (linhas lidas), inclusive quando a consulta devolve poucos resultados.

## Verificação de produção em 15/12/2026

- O Worker `capitulo-de-hoje` servia 100% do tráfego na versão `69e995c1-454f-4137-919a-08266b3cb7df`. O [registro de publicação](https://github.com/erickaoki98/capitulo-de-hoje/actions/runs/42403708170) confirma a mesma versão para `f660ace` após `check:deploy`.
- Às 23h41 de Brasília, o R2 indicava `ready`, atualização às 23h28 e nova tentativa permitida às 23h58. Os rankings de 24 e 48 horas tinham 100 entradas cada. Os 19 testes de `npm run test:d1-protection` passaram nessa base.
- O D1 informou 9.906.616 linhas lidas nas últimas 24 horas. O Insights apontou o sitemap paginado como maior consulta por leituras (cerca de 3,47 milhões). A consulta indexada de acessos do ranking apareceu com cerca de 346 mil. Os valores por consulta são [estimativas por amostragem](https://developers.cloudflare.com/d1/observability/metrics-analytics/), inadequadas para conferir a fatura ou contar execuções exatas.

## Como detectar uma regressão

1. Conferir `npx wrangler d1 info capitulo-de-hoje` e `npx wrangler d1 insights capitulo-de-hoje --time-period 1d --sort-by reads --limit 20`. Se houver um pico, comparar com a janela de 7 dias e separar as leituras do sitemap, da API autenticada e do ranking público.
2. Conferir no R2 o horário e a reserva descritos em **Verificação operacional**. Se o ranking parar, verificar os logs `[d1-ranking-guard]` e `[d1-pressure]`, os limites e os dois índices de cobertura descritos em [proteções de sobrecarga](d1-overload-protection.md). Preservar a reserva e o fallback de artigos recentes.
3. Antes de publicar, validar a base atualizada, rodar `npm run check:deploy` e `npx wrangler deploy --dry-run`. Se uma visita pública passar a ler o histórico de acessos, bloquear a publicação e corrigir a regressão. Manter a trava local do checkout antigo.

## Comportamento

- Artigos públicos leem rankings pré-calculados no R2. Nenhum cache miss, parâmetro de URL, cache purge ou indisponibilidade do R2 dispara agregações de pageviews por visitante.
- O cron existente tenta atualizar o snapshot. Uma reserva condicional no R2 permite no máximo uma tentativa a cada 30 minutos, inclusive entre instâncias e após falhas.
- Cada tentativa consulta, no máximo, 100.001 registros de acessos, 20.001 artigos e 101 categorias arquivadas (o registro adicional detecta estouro). O limite é aplicado antes de filtrar/agregar. A consulta de acessos exige o índice de cobertura existente; ausência do índice bloqueia o ranking em vez de varrer todo o histórico.
- Excesso ou erro preserva o último snapshot por até 48 horas. Depois disso, ou sem snapshot inicial, a página continua usando o fallback existente de artigos recentes. Não há retry rápido após erro.
- Categorias arquivadas e rascunhos são excluídos do snapshot. A renderização continua revalidando os posts públicos.
- URLs de rastreamento continuam compartilhando cache; contagem de pageviews é preservada.

A entrada do produtor é limitada a menos de 180 milhões de registros em 31 dias, independente do número de visitantes. Isso é um limite do produtor de rankings, **não um teto financeiro de toda a conta**: consultas administrativas/autenticadas, leituras de posts, gravações, R2 e Workers têm custos próprios. Não foram alterados contratos de APIs autenticadas como `/api/posts/top?hours=...`.

## Prevenção de regressão

`npm run check:deploy` executa todos os testes e verifica os tipos dos módulos da proteção. O custom build do Wrangler exige essa checagem mesmo no `npx wrangler deploy`. O GitHub Actions existente já usa esse comando, portanto a trava também é executada antes dos deploys de main. O workflow foi preservado porque a credencial GitHub atual não permite editar arquivos de workflow; não houve ampliação de permissões. O desenvolvimento usa Node 24+ por causa dos testes SQLite/TypeScript.

Os testes exercitam o `fetch` real do Worker com cache e R2 indisponíveis e detectam qualquer leitura do histórico de pageviews por visitante. Também verificam concorrência, falhas, orçamento de entrada, fallback, filtros e plano SQLite usando índice de cobertura. Uma mutação temporária reintroduzindo a consulta cara foi rejeitada pelo teste.

O guard é uma proteção dos caminhos de publicação deste repositório. Não impede um proprietário da conta de publicar deliberadamente outra versão/configuração pela API ou painel. Não contornar com `--no-build`, remoção do hook ou deploy de outro checkout.

## Validação original de setembro de 2026

- 36 testes aprovados.
- Verificação TypeScript dos módulos novos aprovada (`tsconfig.cost-guard.json`). A verificação global do projeto possui erros anteriores em tipos/imports de `render.ts`; eles não foram ocultados com stubs nem alterados nesta tarefa.
- Bundle completo do Worker gerado com sucesso por `wrangler deploy --dry-run`.
- Mutação que restabeleceu agregação por visitante falhou como esperado; código correto restaurado e novamente validado.
- Consulta limitada, somente leitura, ao D1 de produção: 39.755 registros nas últimas 48 horas e 13.088 artigos, abaixo dos limites de 100 mil e 20 mil.
- Índice `idx_ph_bucket_path_count` já confirmado em produção. A migration 0007 registra esse índice e o de visitantes para novos ambientes; não é necessário alterar o D1 atual para ativar o Worker.

## Histórico da proposta original de setembro de 2026

Alvo: Worker `capitulo-de-hoje`, domínio `capitulodehoje.com.br`, usando os bindings existentes `DB` e `IMAGES` (`capitulo-de-hoje-images`). O novo estado interno usa `_internal/d1-ranking-guard-v1.json` no R2.

Branch: `codex/protecao-custo-d1`. Escopo exclusivo de commit/publicação (13 arquivos; workflow existente preservado):

- `AGENTS.md`
- `package.json`
- `wrangler.jsonc`
- `tsconfig.cost-guard.json`
- `src/index.ts`
- `src/cache.ts`
- `src/rankingSnapshot.ts`
- `src/rankingSnapshot.test.mjs`
- `src/workerSafety.test.mjs`
- `src/archive.test.mjs`
- `src/publicRankingCache.test.mjs`
- `migrations/0007_d1_cost_guard.sql`
- `docs/d1-cost-protection.md`

Essa lista registra o escopo original. Para publicações futuras, partir da versão protegida atual de `origin/main` e confirmar branch, arquivos e Worker com o responsável. A branch de setembro está desatualizada.

## Verificação operacional

O JSON interno no R2 informa `status` (`ready`, `refreshing` ou `blocked`), `nextAttemptAt` e `snapshot.generatedAt`. Logs de falhas usam `[d1-ranking-guard]`. Não apagar o objeto de controle para forçar atualizações repetidas: a reserva é a proteção contra recorrência.

A rotina não cria alertas de cobrança na conta nem automações de mensagens. Para desfazer uma mudança funcional, preservar o produtor limitado e a proibição de consultas de ranking por visitante; rollback para uma versão anterior ao guard remove esta proteção.
