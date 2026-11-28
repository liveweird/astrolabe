import { useTranslation } from "react-i18next";
import { Menu } from "@mantine/core";
import type { OutlineNode } from "../api/outline";
import { useAfterMenuClose } from "../hooks/useAfterMenuClose";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import { OUTLINE_COLUMNS } from "../utils/outlineTree";
import DestructiveMenuItem from "./DestructiveMenuItem";
import type { OutlineChoice } from "./OutlineTreeCells";
import RowActionsMenu from "./RowActionsMenu";

/**
 * Every command of the keyboard, in a row's menu (`outlines-web.md` "The keys"): add below or inside, rename, indent, outdent, move, assign (a leaf, or everything
 * under a parent: "Assign all below") and delete. The trigger is the row's last roving stop. An item that opens an editor or deletes a row waits for the menu to
 * finish closing (`onClosed`): Mantine's focus return to the kebab would otherwise blur the editor (which commits it) or leave the focus on a removed row.
 * When the menu has closed without such an item the focus goes back to the kebab.
 */
export default function OutlineRowMenu({
  node,
  leaf,
  editor,
  choices,
  trigger,
}: {
  node: OutlineNode;
  leaf: boolean;
  editor: OutlineEditor;
  choices: readonly OutlineChoice[];
  trigger: { tabIndex: number } & Record<string, string | number>;
}) {
  const { t } = useTranslation();
  const { key, name } = node;
  const { later, closed } = useAfterMenuClose(
    () => editor.editing === null && editor.focus(key, OUTLINE_COLUMNS.menu),
  );
  return (
    <RowActionsMenu
      label={t("outline.menu.aria", { name })}
      trigger={trigger}
      onClosed={closed}
    >
      <Menu.Item onClick={later(() => editor.addBelow(key))}>
        {t("outline.menu.addBelow")}
      </Menu.Item>
      <Menu.Item onClick={later(() => editor.addSub(key))}>
        {t("outline.menu.addChild")}
      </Menu.Item>
      <Menu.Item
        onClick={later(() => editor.startEdit(key, OUTLINE_COLUMNS.name))}
      >
        {t("outline.menu.rename")}
      </Menu.Item>
      <Menu.Divider />
      <Menu.Item onClick={() => editor.move("indent", key)}>
        {t("outline.menu.indent")}
      </Menu.Item>
      <Menu.Item onClick={() => editor.move("outdent", key)}>
        {t("outline.menu.outdent")}
      </Menu.Item>
      <Menu.Item onClick={() => editor.move("up", key)}>
        {t("outline.menu.up")}
      </Menu.Item>
      <Menu.Item onClick={() => editor.move("down", key)}>
        {t("outline.menu.down")}
      </Menu.Item>
      <Menu.Divider />
      <Menu.Sub>
        <Menu.Sub.Target>
          <Menu.Sub.Item>
            {leaf ? t("outline.menu.assign") : t("outline.menu.assignBelow")}
          </Menu.Sub.Item>
        </Menu.Sub.Target>
        <Menu.Sub.Dropdown>
          {choices.map((choice) => (
            <Menu.Item
              key={choice.key}
              onClick={() =>
                leaf
                  ? editor.assign(key, { entryKey: choice.key })
                  : editor.assignAllBelow(key, { entryKey: choice.key })
              }
            >
              {choice.label}
            </Menu.Item>
          ))}
          <Menu.Item
            onClick={() =>
              leaf
                ? editor.assign(key, "wontDo")
                : editor.assignAllBelow(key, "wontDo")
            }
          >
            {t("outline.tree.wontDo")}
          </Menu.Item>
          <Menu.Item
            onClick={() =>
              leaf ? editor.assign(key, null) : editor.assignAllBelow(key, null)
            }
          >
            {t("outline.tree.notAssigned")}
          </Menu.Item>
        </Menu.Sub.Dropdown>
      </Menu.Sub>
      <Menu.Divider />
      <DestructiveMenuItem onClick={later(() => editor.requestDelete(key))}>
        {t("outline.menu.delete")}
      </DestructiveMenuItem>
    </RowActionsMenu>
  );
}
