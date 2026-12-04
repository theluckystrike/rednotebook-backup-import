import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, TFile } from 'obsidian-test-mocks/obsidian';
import { readBackup, validateMembers, inspectFiles } from '../src/archive';
import { convertTxt2tags } from '../src/txt2tags';
import { dayBody, hasSection, safeFolder, validateRules, validSection } from '../src/model';
import { prepareImport, writeImport } from '../src/importer';
import RednotebookBackupImportPlugin from '../src/main';
import { bindPro, resetPro } from '../src/pro';
import manifest from '../manifest.json';

afterEach(() => resetPro());

describe('defensive edge cases', () => {
	it('rejects negative, NaN, and non-finite member sizes in validateMembers', () => {
		expect(() => validateMembers([{ name: '2026-01.txt', size: -1 }])).toThrow('invalid member size');
		expect(() => validateMembers([{ name: '2026-01.txt', size: Number.NaN }])).toThrow('invalid member size');
		expect(() => validateMembers([{ name: '2026-01.txt', size: Number.POSITIVE_INFINITY }])).toThrow('invalid member size');
	});

	it('rejects empty Uint8Array in readBackup', () => {
		expect(() => readBackup(new Uint8Array(0))).toThrow('empty');
	});

	it('handles UTF-8 BOM, CRLF, CR, and non-finite or negative shift in convertTxt2tags', () => {
		expect(convertTxt2tags('')).toEqual({ markdown: '', reports: [], images: [] });
		expect(convertTxt2tags('\uFEFF= Heading =\r\nLine 2\rLine 3').markdown).toBe('# Heading\nLine 2\nLine 3');
		expect(convertTxt2tags('= Heading =', Number.NaN).markdown).toBe('# Heading');
		expect(convertTxt2tags('= Heading =', -5).markdown).toBe('# Heading');
		expect(convertTxt2tags('== Sub ==', 10).markdown).toBe('###### Sub');
	});

	it('rejects Windows reserved names with extensions, trailing dot/space segments, and non-string folder values', () => {
		for (const bad of ['A/con.txt', 'A/nul.md', 'A/lpt1.log', 'Notes.', 'A/Folder /B']) {
			expect(() => safeFolder(bad)).toThrow();
		}
		expect(() => safeFolder(null as unknown as string)).toThrow();
	});

	it('clamps invalid categoriesLevel in dayBody and handles CRLF/CR in hasSection', () => {
		const day = { date: '2026-01-01', text: 'Hi', categories: [{ name: 'Tags', values: ['a'] }], source: '2026-01.txt' };
		expect(dayBody(day, 0, Number.NaN).body).toContain('## Categories');
		expect(dayBody(day, 0, -2).body).toContain('# Categories');
		expect(dayBody(day, 0, 99).body).toContain('###### Categories');

		expect(hasSection('Line 1\r\n## RedNotebook\r\nBody', 'RedNotebook')).toBe(true);
		expect(hasSection('Line 1\r## RedNotebook\rBody', 'RedNotebook')).toBe(true);
		expect(hasSection('', 'RedNotebook')).toBe(false);
		expect(hasSection('## RedNotebook', '')).toBe(false);
		expect(validSection(null as unknown as string)).toBe(false);
	});

	it('ignores malformed entries in validateRules', () => {
		expect(validateRules(null as unknown as [])).toEqual([]);
		expect(validateRules([null as never, { category: 'Places', property: 'place' }])).toEqual([{ category: 'Places', property: 'place' }]);
	});

	it('merges into an empty existing note without leading blank lines', async () => {
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const app = App.createConfigured__({ files: { 'Daily/2026-01-01.md': '   \n' } });
		const backup = inspectFiles({ '2026-01.txt': '1: {text: Hello}\n' });
		const plan = prepareImport(app.vault as never, backup, 'Daily');
		const result = await writeImport(app.vault as never, plan, {
			keepSources: false,
			rules: [],
			merge: { section: 'RedNotebook', dates: ['2026-01-01'] },
			cancelled: () => false,
		});
		expect(result.merged).toBe(1);
		const content = await app.vault.read(app.vault.getAbstractFileByPath('Daily/2026-01-01.md') as TFile);
		expect(content.startsWith('## RedNotebook\n\nHello')).toBe(true);
	});

	it('guards onunload against late onLayoutReady callbacks and clears references', async () => {
		const app = App.createConfigured__();
		let readyCb: (() => void) | null = null;
		app.workspace.onLayoutReady = vi.fn((cb: () => void) => { readyCb = cb; });
		const plugin = new RednotebookBackupImportPlugin(app as never, manifest as never);
		await plugin.onload();
		const proRef = plugin.pro!;
		const refreshSpy = vi.spyOn(proRef, 'refresh');
		plugin.onunload();
		expect(plugin.pro).toBeNull();
		readyCb?.();
		expect(refreshSpy).not.toHaveBeenCalled();
	});
});
