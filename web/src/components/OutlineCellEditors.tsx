import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { NativeSelect, TextInput } from "@mantine/core";

/** How an edit ended: Enter, Tab or Shift+Tab (the editor moves on), or the focus leaving the cell. Escape is `onCancel`, never a commit. */
export type EditHow = "enter" | "tab" | "shiftTab" | "blur";

interface Finish {
  /** Called once, with the final value. */
  onDone: (value: string, how: EditHow) => void;
  onCancel: () => void;
}

/** The keys every cell editor shares: Enter and Tab commit (Tab moves on), Escape cancels; the grid never sees them (the editor owns its keys). */
function useEditKeys(value: string, { onDone, onCancel }: Finish, valid: boolean) {
  const done = useRef(false);
  const finish = (how: EditHow) => {
    if (done.current) return;
    if (!valid) {
      // A value the cell cannot take: Enter and Tab stay put, a lost focus drops the edit.
      if (how === "blur") {
        done.current = true;
        onCancel();
      }
      return;
    }
    done.current = true;
    onDone(value, how);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (!done.current) {
        done.current = true;
        onCancel();
      }
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      finish(event.key === "Enter" ? "enter" : event.shiftKey ? "shiftTab" : "tab");
    }
  };
  return { onKeyDown, onBlur: () => finish("blur") };
}

/**
 * The inline editor of a name or an estimate (`outlines-web.md` "The keys"): it takes the focus when it opens (all selected, or at the end after a typed first
 * character), Enter or Tab commit, Escape cancels. `validate` false (an estimate that is not a number) keeps it open and marks it.
 */
export function TextCellEditor({
  label,
  initial,
  typedFirst,
  maxLength,
  inputMode,
  validate,
  ...finish
}: Finish & {
  label: string;
  initial: string;
  /** The text starts as a typed character: the cursor sits after it instead of selecting everything. */
  typedFirst: boolean;
  maxLength: number;
  inputMode?: "decimal" | "text";
  /** Whether the current text can be committed (an estimate that is not a number cannot). */
  validate?: (text: string) => boolean;
}) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const element = input.current;
    if (element === null) return;
    element.focus();
    if (typedFirst) element.setSelectionRange(element.value.length, element.value.length);
    else element.select();
  }, [typedFirst]);
  const valid = validate?.(value) ?? true;
  const keys = useEditKeys(value, finish, valid);
  return (
    <TextInput
      ref={input}
      size="xs"
      aria-label={label}
      value={value}
      maxLength={maxLength}
      inputMode={inputMode}
      error={!valid}
      onChange={(event) => setValue(event.currentTarget.value)}
      {...keys}
    />
  );
}

/** The inline editor of a priority or a milestone: a native select (its arrow keys are its own), committed by Enter, Tab or a lost focus, cancelled by Escape. */
export function SelectCellEditor({ label, initial, options, ...finish }: Finish & { label: string; initial: string; options: readonly { value: string; label: string }[] }) {
  const [value, setValue] = useState(initial);
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => select.current?.focus(), []);
  const keys = useEditKeys(value, finish, true);
  return <NativeSelect ref={select} size="xs" aria-label={label} data={[...options]} value={value} onChange={(event) => setValue(event.currentTarget.value)} {...keys} />;
}
