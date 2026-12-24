import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary.tsx';

let broken = true;

function Screen() {
  if (broken) throw new Error('boom');
  return <p>All good</p>;
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    broken = true;
    vi.restoreAllMocks();
  });

  it('renders its children when nothing fails', () => {
    broken = false;
    render(
      <ErrorBoundary onHome={vi.fn()} onReload={vi.fn()}>
        <Screen />
      </ErrorBoundary>,
    );
    expect(screen.getByText('All good')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a way out instead of a blank page, and resets when the user goes home', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onHome = vi.fn(() => {
      broken = false;
    });
    const onReload = vi.fn();
    render(
      <ErrorBoundary onHome={onHome} onReload={onReload}>
        <Screen />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Reload the app' }));
    expect(onReload).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Back to home' }));
    expect(onHome).toHaveBeenCalledOnce();
    expect(screen.getByText('All good')).toBeInTheDocument();
  });
});
