import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';

let testDb: PastryDb;

beforeEach(async () => {
  testDb = new PastryDb(`ui-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  window.location.hash = '#/';
});

afterEach(async () => {
  await testDb.delete();
});

describe('оболочка приложения', () => {
  it('показывает экран создания профиля на пустой базе', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Pastry OS')).toBeInTheDocument();
    });
    expect(screen.getByText('Создать профиль')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('••••')).toBeInTheDocument();
  });
});
