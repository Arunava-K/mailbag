import { Btn } from "../Btn";
import { PlusIcon } from "../icons";
import { useShell } from "./ShellContext";

/** The primary "New list" action for page headers; a round plus on phones. */
export function NewListButton() {
  const { setNewListOpen } = useShell();
  return (
    <Btn
      variant="primary"
      aria-label="New list"
      onClick={() => setNewListOpen(true)}
      className="max-sm:size-9 max-sm:rounded-full max-sm:p-0 max-sm:[&_svg]:size-[17px]"
    >
      <PlusIcon />
      <span className="max-sm:hidden">New list</span>
    </Btn>
  );
}
