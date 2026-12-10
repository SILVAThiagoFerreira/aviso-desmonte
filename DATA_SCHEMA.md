# Modelo de dados

```text
ReportModel {
  meta: { company, date: YYYY-MM-DD, time: HH:mm, location, observation },
  baseImage: { image, name, bounds: { minX, minY, maxX, maxY } | null } | null,
  logoImage: Image | null,
  strings: [{ id, name, label, sourceType, entities[], unsupported[], holes?, radius: { specific: boolean, people: number | null, machine: number | null, colors: { people: string | null, machine: string | null } } }],
  areas: [{ id, name, label, status: "evacuar" | "liberado", entities[], sourceType }],
  structures: [{ id, name, pageX, pageY, statusFromPdf, status: "evacuar" | "liberado", point: { x, y } }],
  structurePageMap: { x, y, width, height, worldTransform },
  radii: { people: number, machine: number },
  radiusContours: [{ radius, polygons[] }],
  boundsMode: "auto" | "manual",
  manualBounds: { minX, minY, maxX, maxY } | null
}
```

Cada entidade geométrica usa `{ type, points: [{ x, y }], closed, layer }`. Círculos também possuem `radius`.

As strings podem ser carregadas em quantidade ilimitada, cada uma com nome editável. O raio é calculado como buffer planar contínuo em toda a geometria linear; as geometrias resultantes são unidas por raio e somente seus contornos são renderizados. O status da área é calculado automaticamente: `evacuar` quando a área intercepta um contorno e `liberado` quando fica fora.

O campo `radius` (v1.20.37) define o raio próprio da string. Com `specific: false` (padrão, também para projetos anteriores sem o campo) a string usa o raio geral e `people`/`machine` são ignorados. Com `specific: true` a string sai do cálculo geral e gera um círculo por tipo informado: `people` e `machine` são metros positivos ou `null` (sem raio daquele tipo). `colors.people` e `colors.machine` são `#rrggbb` sorteados da lista de tons do seu tipo em `specificRadiusColors` (ou `null` sem valor), salvos para manter o tom entre renderizações. Valor ou cor inválidos em projeto impedem a importação. Os contornos específicos ficam em `radiusContours` com `kind` (`people` | `machine`), `color`, `specific: true`, `stringId` e `stringLabel`. Um contorno pode trazer `mask` (polígonos dos demais raios do mesmo tipo, geral e específicos): é só para o desenho, que oculta o traço dentro dela; `polygons` e a união dos contornos não mudam.

O campo `holes` é opcional: vale `null` quando a string não veio de furos do OPIT, ou um objeto `{ count, layers[], contours, contourVertices, attached, isolated, interior }`, com a quantidade de furos reconhecidos (`count`), as camadas de origem (`layers`), o número de contornos (`contours`) e de vértices (`contourVertices`) e as contagens de furos incorporados ao contorno (`attached`), isolados que ficaram de fora (`isolated`) e interiores (`interior`). O contorno gerado entra em `entities` como polilinha fechada `{ type: 'polyline', points[{ x, y }], closed: true, layer }`, com `layer` igual à camada dos furos. Os furos em si não ficam em `entities`.

O catálogo de estruturas em `data/structures.json` preserva os 54 códigos e nomes extraídos da prancha PDF de 04/08/2026. A posição de cada ponto é armazenada em coordenadas da página e convertida para a referência espacial do projeto pelo `worldTransform` calibrado com o mapa de referência; o status histórico do PDF não substitui o cálculo atual. A cada renderização, o ponto é testado contra todos os contornos ativos: dentro ou sobre um raio significa `evacuar`; fora de todos os raios significa `liberado`.

As áreas fechadas são desenhadas como diferença azul em relação à união dos raios e interseção vermelha com essa máscara. Assim, um mesmo sólido pode conter trecho azul fora do cerco e trecho vermelho dentro dele, sem alterar o contorno original.

O catálogo inclui ainda a Portaria - G3 (55), vinculada à poligonal que contém o ponto de `Portaria G3.txt`, e a PILHA DE ESTÉRIL - SUL (56). O arquivo `ESTRUTURAS PROXIMAS/pde-sul.dxf` contém uma hachura sólida em planta com os 5.532 vértices do DXF da base rochosa, na cota 300 m.

Os pontos de bloqueio são salvos como `{ x, y, label, color }`. O campo `color` é um hexadecimal `#rrggbb` escolhido de `report.blockingPointColors` no `config.json` entre as cores que se destacam do fundo sob o ícone (`report.blockingPointContrast`). Projetos anteriores sem o campo recebem cor ao serem importados, e todos os pontos são revalidados contra o fundo atual, com aviso ao usuário; uma cor com formato inválido interrompe a importação. A legenda numera os pontos de bloqueio pela ordem do array, usando `report.legend.blockingPointLabel` (`Ponto de Bloqueio #{number}`).

Fonte externa: os interditados (v1.20.38) vêm da planilha do Google Drive, não do arquivo de projeto. Aba `INTERDITADOS` (criada pelo `backend/Interditados.gs`), uma linha por ponto, cabeçalho na linha 1: `id` (texto único, estável), `nome` (texto, até 70 caracteres, aparece na legenda), `x` e `y` (números, coordenadas do projeto como em `points`), `atualizado_em` (data ISO gravada pelo backend). A leitura é `GET <interditados.endpoint>?action=getInterditados` (JSONP), que responde `{ ok, points[{ id, label, x, y }], diaDesmonte, savedAt, lastSaveId }` (`diaDesmonte` a partir da v1.20.62, ver abaixo). A gravação é `POST` de formulário com `payload` = `{ action: 'saveInterditados', token, saveId, points[] }`: regrava a lista inteira e guarda `saveId` para confirmação. Linha com id, nome, x ou y inválidos interrompe a leitura com o número da linha. Os interditados não entram no arquivo de projeto e não são apagados por "Limpar".

Nº do dia de desmonte (v1.20.62): aba `CONTROLE` da mesma planilha, criada pelo backend, cabeçalho `chave | valor | atualizado_em`. Linha 2, chave `numero_dia`: inteiro de 1 a 9999 (`interditados.diaDesmonte.min` e `max`), gravado como texto. Linha 3, chave `data_aviso`: data do aviso em `AAAA-MM-DD`, ou vazia. Outras chaves são ignoradas. A data é gravada junto com o Nº (v1.20.64): ao mudar `#date` ou `#blastNumber` o app regrava as duas linhas; na abertura, a `data_aviso` lida preenche `#date` quando o Nº é preenchido. Horário não entra na planilha. Leitura: o `getInterditados` devolve `diaDesmonte: { numero, data } | null` (`null` = nada gravado; `data` = `null` quando não há data). Gravação: `POST` de formulário com `payload` = `{ action: 'saveDiaDesmonte', token, saveId, diaDesmonte: { numero, data } }`, confirmada quando `lastSaveId` devolve o `saveId`. Resposta sem o campo `diaDesmonte` significa backend antigo (é preciso republicar). No app, o estado é `state.diaDesmonteSaved` (último valor lido ou confirmado) e o campo `#blastNumber` do formulário. Uma linha inválida em `CONTROLE` interrompe a leitura com a linha indicada.

## Pacote ZIP (v1.20.61)

Saída, não fonte de dados. O botão `Baixar ZIP` grava um ZIP sem compressão com quatro arquivos. Os nomes vêm de `exportPackage` no `config.json`; `{id}` é o número do dia de desmonte e a data (por exemplo `58-2026-08-04`), ou só a data sem número, ou `sem-data` sem data.

| id | Arquivo | Conteúdo |
| --- | --- | --- |
| `aviso-pdf` | `aviso-desmonte-aviso-{id}.pdf` | Prancha em PDF de uma página, a mesma de `Gerar aviso em PDF`. |
| `croqui-png` | `aviso-desmonte-croqui-{id}.png` | Prancha completa em PNG a 3× (4800 × 4536 px com `report.canvasWidth` 1600 e `report.canvasHeight` 1512). |
| `tabela-png` | `aviso-desmonte-tabela-{id}.png` | Canvas `#noticeCanvas` em PNG, com `report.outputScale` (2313 × 375 px com a configuração atual; a largura cresce se o texto das regiões exigir). |
| `projeto-json` | `aviso-desmonte-projeto-{id}.json` | Arquivo de projeto `aviso-desmonte-project`, versão 1, igual a `Exportar arquivo de projeto`. |

ZIP `aviso-desmonte-pacote-{id}.zip`: método 0 (STORE), CRC-32 em cada entrada, nomes UTF-8 com flag bit 11, data de modificação do momento da geração, sem ZIP64 (até 4 GiB e 65.535 entradas).
