"use client";

import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { toastManager } from "@/lib/toast";

const TOAST_MS = 4000;

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((t) => (
    <Toast.Root
      key={t.id}
      toast={t}
      role="status"
      className="sheet flex w-[min(24rem,calc(100vw-2rem))] items-center gap-3 py-2 pr-2 pl-5 transition-[opacity,translate] duration-200 ease-out-expo motion-reduce:transition-none data-[starting-style]:translate-y-2 data-[starting-style]:opacity-0 data-[ending-style]:translate-y-2 data-[ending-style]:opacity-0"
    >
      <Toast.Title className="flex-1 text-sm font-bold" />
      <Toast.Close aria-label="Dismiss" className="grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-secondary">
        <X className="size-4" aria-hidden="true" />
      </Toast.Close>
    </Toast.Root>
  ));
}

/** Mounted once in the root layout; where it sits is decided in globals.css (above the dock when there is one). */
export function Toaster() {
  return (
    <Toast.Provider toastManager={toastManager} timeout={TOAST_MS}>
      <Toast.Portal>
        <Toast.Viewport className="toast-viewport print:hidden!">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
