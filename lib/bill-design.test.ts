import { expect, test } from 'vitest';
import { billDesigns, decodeBillPaper, defaultPaperSettings, encodeBillPaper, type BillDesign } from './bill-design';

test('original paper names keep their appearance and adjustments round-trip', () => {
  for (const paper of Object.keys(billDesigns) as BillDesign[]) {
    expect(encodeBillPaper(paper)).toBe(paper);
    expect(decodeBillPaper(paper)).toEqual({ paper, paperSettings: defaultPaperSettings });
    for (const paperSettings of [{ ink: 0, size: 65 }, { ink: 165, size: 155 }, { ink: 70, size: 110 }]) {
      expect(decodeBillPaper(encodeBillPaper(paper, paperSettings))).toEqual({ paper, paperSettings });
    }
  }
});

test('unrecognized papers and invalid adjustments have safe defaults', () => {
  for (const value of [null, 'toString', 'unknown:50:90']) {
    expect(decodeBillPaper(value)).toEqual({ paper: 'classic', paperSettings: defaultPaperSettings });
  }
  for (const value of ['waves:5', 'waves:999:65', 'waves:95:0', 'waves:4:100', 'waves:5:90:extra']) {
    expect(decodeBillPaper(value)).toEqual({ paper: 'waves', paperSettings: defaultPaperSettings });
  }
});
