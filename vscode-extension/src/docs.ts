// Documentation: the published Docusaurus site (website/ in the repo). One source of
// truth — pages are opened on the site, not bundled. When the workspace is the TaskSAT
// repo, "local" opens the Markdown source in VS Code's preview instead (works offline).

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export const DOCS_BASE = 'https://nasa-jpl.github.io/tasksat/docs';

export interface DocPage { id: string; title: string; slug: string; local: string; icon: string; detail: string }

/** Slugs from the pages' front matter (website/docs/**). */
export const DOC_PAGES: DocPage[] = [
  { id: 'intro', title: 'Introduction', slug: '', local: 'intro.md', icon: 'home', detail: 'What TaskSAT is' },
  { id: 'getting-started', title: 'Getting Started', slug: 'getting-started', local: 'getting-started/installation.md', icon: 'rocket', detail: 'Installation and a first run' },
  { id: 'tutorial', title: 'Tutorial', slug: 'tutorial', local: 'getting-started/tutorial.md', icon: 'mortar-board', detail: 'The rover example, step by step' },
  { id: 'manual', title: 'Manual', slug: 'manual', local: 'reference/manual.md', icon: 'book', detail: 'The TaskNet language and the verifier' },
  { id: 'grammar', title: 'Grammar', slug: 'grammar', local: 'reference/grammar.md', icon: 'symbol-keyword', detail: 'Language syntax' },
  { id: 'grammar-formal', title: 'Formal Grammar', slug: 'grammar-formal', local: 'reference/grammar-formal.md', icon: 'symbol-structure', detail: 'BNF generated from the parser' },
  { id: 'smt-encoding', title: 'SMT Encoding', slug: 'smt-encoding', local: 'theory/smt-encoding.md', icon: 'circuit-board', detail: 'How schedules become SMT formulas' },
  { id: 'cegis', title: 'Realizability (CEGIS)', slug: 'cegis', local: 'theory/cegis.md', icon: 'beaker', detail: 'The ∀∃ realizability check' },
];

/** `…/docs` for the intro (its slug is `/`; `…/docs/` is a 404 on GitHub Pages). */
function docUrl(p: DocPage): string {
  return p.slug ? `${DOCS_BASE}/${p.slug}` : DOCS_BASE;
}

function localDocsRoot(): string | undefined {
  for (const f of vscode.workspace.workspaceFolders ?? []) {
    const d = path.join(f.uri.fsPath, 'website', 'docs');
    if (fs.existsSync(path.join(d, 'intro.md'))) return d;
  }
  return undefined;
}

/** Open a doc page on the site (in the default browser). With no id, let the user pick. */
export async function openDocs(id?: string): Promise<void> {
  let page = DOC_PAGES.find(p => p.id === id);
  if (!page) {
    const local = localDocsRoot();
    type Item = vscode.QuickPickItem & { page: DocPage; local?: boolean };
    const items: Item[] = DOC_PAGES.map(p => ({ label: `$(${p.icon}) ${p.title}`, detail: p.detail, page: p }));
    if (local) {
      items.push({ label: '', kind: vscode.QuickPickItemKind.Separator, page: DOC_PAGES[0] });
      items.push(...DOC_PAGES.map(p => ({
        label: `$(markdown) ${p.title}`, description: 'local Markdown source', page: p, local: true,
      })));
    }
    const pick = await vscode.window.showQuickPick(items, { title: 'TaskSAT documentation', matchOnDetail: true });
    if (!pick) return;
    if (pick.local && local) {
      await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(path.join(local, pick.page.local)));
      return;
    }
    page = pick.page;
  }
  await vscode.env.openExternal(vscode.Uri.parse(docUrl(page)));
}

/** Sidebar "Documentation" view: one row per page, plus Getting Started / Help. */
export class DocsTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  getTreeItem(i: vscode.TreeItem): vscode.TreeItem {
    return i;
  }

  getChildren(): vscode.TreeItem[] {
    const walk = new vscode.TreeItem('Walkthrough: using the extension');
    walk.iconPath = new vscode.ThemeIcon('lightbulb');
    walk.command = { command: 'tasksat.walkthrough', title: 'Open walkthrough' };
    const rows = DOC_PAGES.map(p => {
      const t = new vscode.TreeItem(p.title);
      t.description = p.detail;
      t.tooltip = docUrl(p);
      t.iconPath = new vscode.ThemeIcon(p.icon);
      t.command = { command: 'tasksat.openDocs', title: 'Open', arguments: [p.id] };
      return t;
    });
    return [walk, ...rows];
  }
}
