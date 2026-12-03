import { createEffect, onCleanup, type JSX } from 'solid-js';
import { X } from 'lucide-solid';
import { Kbd } from './ui';

interface ModalDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  wide?: boolean;
  onClose: () => void;
  children: JSX.Element;
}

export function ModalDialog(props: ModalDialogProps) {
  let dialogRef: HTMLDialogElement | undefined;

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;
    if (props.open && !dlg.open) {
      dlg.showModal();
    } else if (!props.open && dlg.open) {
      dlg.close();
    }
  });

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;

    const onCloseEvt = () => {
      if (props.open) props.onClose();
    };
    dlg.addEventListener('close', onCloseEvt);

    // Fallback light-dismiss for browsers without native `closedby` (Safari)
    const onClickFallback = (event: MouseEvent) => {
      if (event.target !== dlg) return;
      const rect = dlg.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dlg.close();
    };
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dlg.addEventListener('click', onClickFallback);
    }

    onCleanup(() => {
      dlg.removeEventListener('close', onCloseEvt);
      dlg.removeEventListener('click', onClickFallback);
    });
  });

  return (
    <dialog
      ref={dialogRef}
      class={`sw-dialog ${props.wide ? 'wide' : ''}`}
      {...({ closedby: 'any' } as any)}
      aria-label={props.title}
    >
      <div class="dialog-header">
        <div>
          <h2 class="dialog-title">{props.title}</h2>
          {props.subtitle && <div class="dialog-subtitle">{props.subtitle}</div>}
        </div>
        <button
          type="button"
          class="btn btn-ghost"
          onClick={() => dialogRef?.close()}
          aria-label="Close dialog"
        >
          <Kbd>Esc</Kbd>
          <X size={15} />
        </button>
      </div>
      <div class="dialog-body scroller">{props.children}</div>
    </dialog>
  );
}
