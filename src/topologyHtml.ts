import { recurringCosts } from './costs'
import type { Language, Translator } from './i18n'
import { getStatus, kindLabels, projectLinks, type Resource } from './model'
import { escapeXml, type makeTopologySvg } from './topologyExport'

type SnapshotOptions = {
  today: string
  language: Language
  t: Translator
  money: (amount: number) => string
}

/** Only the rendered diagram and the fields below travel with the file. */
export function makeTopologyHtml(
  graph: NonNullable<ReturnType<typeof makeTopologySvg>>,
  resources: Resource[],
  { language, t, money, today }: SnapshotOptions,
) {
  const { annual } = recurringCosts(resources)
  const rows = resources.filter((item) => item.kind === 'project').map((project) => {
    const linked = projectLinks(project, resources)
    const list = linked.map((item) => `<li>${t(kindLabels[item.kind].name)} · ${escapeXml(item.name)}</li>`).join('')
    return `<tr><th scope="row">${escapeXml(project.name)}</th><td>${t(getStatus(project, today))}</td>
<td>${escapeXml(project.stack) || '—'}</td><td>${list
  ? `<details><summary>${t('Links')} (${linked.length})</summary><ul>${list}</ul></details>`
  : t('No linked resources')}</td></tr>`
  }).join('')
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>StackAtlas · ${t('Architecture snapshot')}</title>
<style>
body { margin: auto; padding: clamp(16px, 4vw, 48px); max-width: 1200px; color: #19283d; background: #f7f9fc; font: 15px/1.5 system-ui, sans-serif }
h1 { margin: 0; font-size: clamp(24px, 4vw, 32px) }
h2 { margin: 24px 0 10px; font-size: 19px }
header, dl { display: flex; align-items: center; flex-wrap: wrap; gap: 12px 32px; margin: 0 }
header { justify-content: space-between }
dt, thead, header strong { font-size: 13px; color: #45607c }
dd { margin: 0; font-size: 22px; font-weight: 650; font-variant-numeric: tabular-nums }
section { overflow: auto; background: white; border: 1px solid #d6e0eb; border-radius: 10px }
table { width: 100%; text-align: left; border-collapse: collapse }
th, td { padding: 10px 14px; vertical-align: top; overflow-wrap: anywhere; min-width: 7rem }
td, tbody th { border-top: 1px solid #e1e7f0 }
summary, label { cursor: pointer; color: #12655d }
ul { margin: 6px 0; padding-inline-start: 18px }
svg { display: block; margin: auto }
#fit:checked ~ section svg { max-width: 100%; height: auto }
label { display: inline-block; margin-bottom: 8px }
@media (max-width: 680px) {
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
  table, tbody { display: block }
  tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; padding: 14px }
  tr + tr { border-top: 1px solid #e1e7f0 }
  td, tbody th { padding: 0; min-width: 0; border: 0 }
  td:nth-child(n+3) { grid-column: 1 / -1 }
}
</style>
</head>
<body>
<header><div><strong>StackAtlas</strong><h1>${t('Architecture snapshot')}</h1></div>
<dl><div><dt>${t('Monthly equivalent')}</dt><dd>${escapeXml(money(annual / 12))}</dd></div>
<div><dt>${t('Annual total')}</dt><dd>${escapeXml(money(annual))}</dd></div></dl></header>
<main>
<h2 id="diagram">${t('Dependency graph')}</h2>
<input type="checkbox" id="fit" checked> <label for="fit">${t('Fit view')}</label>
<section aria-labelledby="diagram" tabindex="0">${graph.svg}</section>
<h2 id="projects">${t('Projects')}</h2>
${rows ? `<section aria-labelledby="projects" tabindex="0"><table>
<thead><tr><th scope="col">${t('Project')}</th><th scope="col">${t('Status')}</th><th scope="col">${t('Stack')}</th><th scope="col">${t('Linked stack')}</th></tr></thead>
<tbody>${rows}</tbody></table></section>` : `<p>${t('No projects')}</p>`}
</main>
</body>
</html>`
}
