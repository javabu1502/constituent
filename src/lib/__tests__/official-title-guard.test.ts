import { describe, it, expect } from 'vitest';
import { officialTitleGuard, letterProblems } from '../letter-fidelity';

describe('officialTitleGuard', () => {
  it('a short title that is the bill name is not official text (a letter may name the bill)', () => {
    expect(officialTitleGuard('Child Care for Working Families Act')).toBeNull();
    expect(officialTitleGuard('Head Start for Our Future Act of 2025')).toBeNull();
  });
  it('long official titles stay guarded', () => {
    expect(officialTitleGuard('AN ACT relating to child care; revising provisions governing subsidies; and providing other matters properly relating thereto')).not.toBeNull();
    expect(officialTitleGuard('To amend title 42, United States Code, to expand access to child care for working families')).not.toBeNull();
    expect(officialTitleGuard('Revises provisions relating to child care. (BDR 38-412)')).toBe('Revises provisions relating to child care');
  });
  it('a sentence naming the bill by its name is not flagged as a pasted title', () => {
    const ctx = { supporter: 'I do not want a new federal program.', material: 'Child Care for Working Families Act', billRef: 'S. 2295', billTitle: officialTitleGuard('Child Care for Working Families Act'), points: [] };
    const problems = letterProblems('Please vote against the Child Care for Working Families Act.', ctx as never);
    expect(JSON.stringify(problems)).not.toMatch(/official title pasted/);
  });
});
