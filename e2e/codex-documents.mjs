import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { createJiti } from "jiti";

// Opt-in local test: uses the user's explicitly imported resources, no model/API calls.
const jiti = createJiti(import.meta.url);
const { getCodexDocumentsInstallation } = await jiti.import("../lib/codex-documents.ts");
const { execFileSandboxed } = await jiti.import("../lib/sandbox/exec.ts");
const { canReadPath, canWritePath } = await jiti.import("../lib/sandbox/path-policy.ts");
const installation = getCodexDocumentsInstallation();
assert.ok(installation, "Run node bin/import-codex-documents.mjs first");
await mkdir(".local", { recursive: true });
const workspace = await mkdtemp(path.resolve(".local/codex-document-smoke-"));
const policy = { mode: "workspace-write", projectRoot: workspace, network: false };
const runner = path.join(installation.root, "runtime.mjs");
const run = async (args, cwd = workspace) => {
  const result = await execFileSandboxed(process.execPath, [runner, ...args], { cwd, policy, timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });
  if (result.stderr) console.error(result.stderr.slice(-3000));
  return result.stdout;
};
for (const kind of ["pdf", "documents", "spreadsheets"]) await run(["prepare", kind, path.join(workspace, kind)]);
assert.equal(canReadPath(policy, path.join(installation.root, "plugins/pdf/skills/pdf/SKILL.md")), true);
assert.equal(canWritePath(policy, path.join(installation.root, "installation.json")), false);
assert.equal(canReadPath(policy, path.resolve(process.env.HOME, ".codex/auth.json")), false);

const python = `from pathlib import Path
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter
from docx import Document
root = Path(${JSON.stringify(workspace)})
c = canvas.Canvas(str(root / 'pdf/source.pdf'))
c.drawString(72, 720, 'my-pi original Codex PDF runtime')
c.showPage()
c.drawString(72, 720, 'Second page')
c.save()
reader = PdfReader(root / 'pdf/source.pdf')
assert len(reader.pages) == 2
assert 'my-pi original Codex' in reader.pages[0].extract_text()
writer = PdfWriter()
writer.add_page(reader.pages[1])
with open(root / 'pdf/extracted.pdf', 'wb') as stream:
    writer.write(stream)
assert len(PdfReader(root / 'pdf/extracted.pdf').pages) == 1
doc = Document()
doc.add_heading('Original Codex runtime smoke test', 0)
doc.add_paragraph('Before editing')
doc.save(root / 'documents/source.docx')
doc = Document(root / 'documents/source.docx')
doc.paragraphs[1].text = 'Edited in my-pi with bundled python-docx'
doc.save(root / 'documents/edited.docx')
assert Document(root / 'documents/source.docx').paragraphs[1].text == 'Before editing'
assert 'Edited in my-pi' in Document(root / 'documents/edited.docx').paragraphs[1].text
print('PDF create/read/extract and DOCX create/read/edit passed')
`;
await writeFile(path.join(workspace, "create_documents.py"), python);
for (const [kind, format] of [["pdf", "pdf"], ["documents", "docx"]]) {
  await run(["node", "container_tools/mark_artifact_operation_started.mjs", "--operation-kind", "create", "--expected-output-count", "2", "--output-format", format], path.join(workspace, kind));
}
console.log(await run(["python", path.join(workspace, "create_documents.py")]));
await run(["tool", "pdftoppm", "-f", "1", "-singlefile", "-scale-to", "900", "-png", path.join(workspace, "pdf/extracted.pdf"), path.join(workspace, "pdf/preview")]);
await run(["python", path.join(installation.root, "plugins/documents/skills/documents/render_docx.py"), path.join(workspace, "documents/edited.docx"), "--output_dir", path.join(workspace, "documents/render"), "--emit_pdf"]);

const js = `import fs from 'node:fs/promises';
import { Workbook, FileBlob, SpreadsheetFile } from '@oai/artifact-tool';
const root = ${JSON.stringify(path.join(workspace, "spreadsheets"))};
const wb = Workbook.create();
const sheet = wb.worksheets.add('Summary');
sheet.getRange('A1:C3').values = [['Item','Units','Price'],['A',2,10],['B',3,20]];
sheet.getRange('D1').values = [['Total']];
sheet.getRange('D2:D3').formulas = [['=B2*C2'],['=B3*C3']];
sheet.getRange('C5').values = [['Grand total']];
sheet.getRange('D5').formulas = [['=SUM(D2:D3)']];
sheet.getRange('A1:D5').format.columnWidth = 18;
wb.recalculate();
console.log((await wb.inspect({kind:'table',range:'Summary!A1:D5',include:'values,formulas',tableMaxRows:5,tableMaxCols:4})).ndjson);
await (await SpreadsheetFile.exportXlsx(wb)).save(root+'/source.xlsx');
const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(root+'/source.xlsx'));
const edited = imported.worksheets.getItem('Summary');
edited.getRange('B2').values = [[4]];
imported.recalculate();
console.log((await imported.inspect({kind:'table',range:'Summary!A1:D5',include:'values,formulas',tableMaxRows:5,tableMaxCols:4})).ndjson);
await (await SpreadsheetFile.exportXlsx(imported)).save(root+'/edited.xlsx');
const preview = await imported.render({sheetName:'Summary',range:'A1:D5',scale:1.5,format:'png'});
await fs.writeFile(root+'/preview.png',new Uint8Array(await preview.arrayBuffer()));
`;
await writeFile(path.join(workspace, "spreadsheets/builder.mjs"), js);
await run(["node", "container_tools/mark_artifact_operation_started.mjs", "--operation-kind", "create", "--expected-output-count", "2", "--output-format", "xlsx"], path.join(workspace, "spreadsheets"));
console.log(await run(["node", "builder.mjs"], path.join(workspace, "spreadsheets")));
// Independent validation only, not an alternate spreadsheet authoring implementation.
await run(["python", "-c", `from openpyxl import load_workbook\nfrom pathlib import Path\nr=Path(${JSON.stringify(path.join(workspace, "spreadsheets"))})\ns=load_workbook(r/'source.xlsx',data_only=True)['Summary']\ne=load_workbook(r/'edited.xlsx',data_only=True)['Summary']\nf=load_workbook(r/'edited.xlsx',data_only=False)['Summary']\nassert s['D5'].value == 80, s['D5'].value\nassert e['D5'].value == 100, e['D5'].value\nassert f['D5'].value == '=SUM(D2:D3)', f['D5'].value\nprint('Original artifact-tool XLSX import/edit/recalculate/export verified')`]);
for (const file of ["pdf/preview.png", "documents/render/page-1.png", "spreadsheets/preview.png"]) assert.ok((await stat(path.join(workspace, file))).size > 0);
// A successful renderer exit and nonempty PNG do not prove visible text. This
// fixture contains known black text: a white page must fail acceptance.
await run(["python", "-c", `from PIL import Image\nfrom pathlib import Path\nr=Path(${JSON.stringify(workspace)})\nfor name in ['pdf/preview.png','documents/render/page-1.png','spreadsheets/preview.png']:\n im=Image.open(r/name).convert('RGB')\n assert im.convert('L').point(lambda value: 255 if value < 230 else 0).histogram()[255] > 50, f'Blank rendered fixture: {name}'\nprint('Known-text render fixtures contain visible content')`]);
await writeFile(path.join(workspace, "result.json"), JSON.stringify({ workspace, version: installation.version, sandbox: policy, passed: true }, null, 2));
console.log(`Codex document smoke tests passed (network-off Sandbox). Artifacts: ${workspace}`);
