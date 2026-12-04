import { TEXT } from './copy';
import { Plugin } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { readBackup, type Backup } from './archive';
import { prepareImport, writeImport, type ImportPlan, type ImportResult, type WriteOptions } from './importer';
import { ImportModal } from './modal';
import { validateRules, type Rule } from './model';
import { SPONSORS, bindPro, isPro, resetPro, proNotice } from './pro';
import { RednotebookBackupImportSettingTab, normalizeSettings, type RednotebookBackupImportSettings } from './settings';
import { setupHello } from './hello/index';
import WHATS_NEW from './whats-new.json';

export default class RednotebookBackupImportPlugin extends Plugin {
	settings: RednotebookBackupImportSettings = normalizeSettings(null);
	pro: SponsorsManager | null = null;
	private tab: RednotebookBackupImportSettingTab | null = null;
	private modals = new Set<ImportModal>();
	private importing = false;
	private unloaded = false;

	async onload(): Promise<void> {
		this.unloaded = false;
		// First: "What's new" reads its state before the settings load (packages/hello). It does not wait.
		setupHello(this, WHATS_NEW);
		await this.loadSettings();
		if (this.unloaded) return;
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.tab = new RednotebookBackupImportSettingTab(this.app, this);
		this.addSettingTab(this.tab);
		this.register(pro.onChange(() => { if (this.unloaded) return; this.tab?.update(); for (const modal of this.modals) modal.updatePro(); }));
		this.addCommand({ id: 'import-backup', name: TEXT.title, callback: () => { this.openImport(); } });
		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			void pro.refresh();
			this.registerInterval(window.setInterval(() => { if (!this.unloaded) void pro.refresh(); }, 6 * 60 * 60 * 1000));
		});
	}
	onunload(): void {
		this.unloaded = true;
		this.importing = false;
		this.closeImportWindows();
		this.pro = null;
		this.tab = null;
		resetPro();
	}
	closeImportWindows(): void {
		for (const modal of [...this.modals]) modal.close();
		this.modals.clear();
	}
	openImport(backup?: Backup): ImportModal {
		this.closeImportWindows();
		const modal = new ImportModal(this, backup);
		this.modals.add(modal);
		modal.open();
		return modal;
	}
	closed(modal: ImportModal): void { this.modals.delete(modal); }
	readBackup(bytes: Uint8Array): Backup { return readBackup(bytes); }
	prepare(backup: Backup, folder: string): ImportPlan { return prepareImport(this.app.vault, backup, folder); }
	/** Writes the plan. Pro options are checked again here, at execution time. */
	async importPlan(plan: ImportPlan, options: Partial<WriteOptions> = {}): Promise<ImportResult> {
		if (this.importing) throw new Error('An import is in progress.');
		if (options.merge && !isPro()) throw new Error(TEXT.needMerge);
		const full: WriteOptions = {
			keepSources: options.keepSources ?? this.settings.keepSources,
			rules: isPro() ? this.settings.rules : [],
			merge: options.merge ?? null,
			cancelled: options.cancelled ?? (() => false),
		};
		this.importing = true;
		try { return await writeImport(this.app.vault, plan, full); } finally { this.importing = false; }
	}
	async saveRules(rules: Rule[]): Promise<boolean> {
		if (!isPro()) { proNotice(TEXT.needRules); return false; }
		this.settings.rules = validateRules(rules);
		await this.saveSettings();
		return true;
	}
	async loadSettings(): Promise<void> { this.settings = normalizeSettings(await this.loadData()); }
	async saveSettings(): Promise<void> { await this.saveData(this.settings); }
}
