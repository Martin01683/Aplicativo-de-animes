import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { isDynamicImportError } from '../lib/lazyImport';

interface ChunkErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ChunkErrorBoundaryState {
  error: Error | null;
}

export class ChunkErrorBoundary extends Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ChunkErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled via graceful recovery UI below.
  }

  private handleRetry = () => {
    const wasChunkError = isDynamicImportError(this.state.error);
    this.setState({ error: null });
    this.props.onReset?.();
    if (wasChunkError && typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    const isChunk = isDynamicImportError(this.state.error);
    return (
      <div
        role="alert"
        className="mx-auto my-8 max-w-md rounded-2xl border border-white/10 bg-[#151921] p-6 text-center"
      >
        <p className="text-sm font-semibold text-white">
          {this.props.fallbackTitle || 'Não foi possível carregar esta tela'}
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
          {isChunk
            ? 'Uma atualização ou oscilação de conexão impediu o carregamento deste módulo. Recarregue para continuar.'
            : 'Ocorreu um erro inesperado ao renderizar este conteúdo.'}
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="mt-4 inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{isChunk ? 'Recarregar página' : 'Tentar novamente'}</span>
        </button>
      </div>
    );
  }
}
