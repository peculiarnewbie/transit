import { onMount, type JSX } from "solid-js";
import X from "lucide-solid/icons/x";
import type { Translate } from "./display.js";

export function Modal(props: {
  title: string;
  close: () => void;
  children: JSX.Element;
  t: Translate;
}) {
  let dialog!: HTMLDialogElement;
  onMount(() => dialog.showModal());
  return (
    <dialog
      class="planner-dialog"
      ref={(el) => {
        dialog = el;
      }}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.close();
      }}
      onClick={(e) => {
        if (e.target === dialog) props.close();
      }}
    >
      <div class="modal-inner">
        <header>
          <h2>{props.title}</h2>
          <button class="icon-btn" aria-label={props.t("Close", "Tutup")} onClick={props.close}>
            <X size={21} />
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
