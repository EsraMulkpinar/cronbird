import { useState } from "react";
import type { ProjectsView } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import { useT } from "../locale.js";
import { Palette, type PaletteItem } from "../ui/palette.js";
import { Button } from "../ui/ui.js";

const useProjects = () => useQuery(["settings"], () => api().projects.get());

const nameOf = (view: ProjectsView | undefined, path: string | null): string | null =>
  path === null ? null : (view?.projects.find((p) => p.path === path)?.name ?? null);

/**
 * The project coding work starts in, as a button that opens the list. The
 * choice itself is the caller's to keep.
 */
export function ProjectButton({
  value,
  onPick,
  label,
  extra = [],
  ghost = false,
}: {
  /** The chosen repository, or null for none. */
  readonly value: string | null;
  readonly onPick: (path: string | null) => unknown;
  /** What the list is for, above the results. */
  readonly label: string;
  readonly extra?: readonly PaletteItem[];
  readonly ghost?: boolean;
}) {
  const t = useT();
  const q = useProjects();
  const [open, setOpen] = useState(false);
  const mutation = useMutation();
  const close = () => {
    setOpen(false);
    mutation.setError(null);
  };
  const pick = (path: string | null) =>
    void mutation.run(async () => {
      await onPick(path);
      close();
    });
  const add = () =>
    void mutation.run(async () => {
      const result = await api().projects.add();
      if (result.error) throw new Error(result.error);
      // One repository: that is the choice. Several: they are now in the list.
      if (result.added.length === 1 && result.added[0]) {
        await onPick(result.added[0]);
        close();
      } else q.reload();
    });

  return (
    <>
      <Button
        variant={ghost ? "ghost" : "default"}
        icon="folder"
        aria-haspopup="dialog"
        title={value ?? undefined}
        onClick={() => setOpen(true)}
      >
        {nameOf(q.data, value) ?? t("projects.choose")}
      </Button>
      {open ? (
        <Palette
          label={label}
          error={mutation.error}
          onClose={close}
          items={[
            ...(q.data?.projects ?? []).map((p) => ({
              id: p.path,
              title: p.name,
              detail: p.folder,
              current: p.path === value,
              onSelect: () => pick(p.path),
            })),
            ...extra.map((item) => ({
              ...item,
              onSelect: () => {
                item.onSelect();
                close();
              },
            })),
            {
              id: "none",
              title: t("projects.none"),
              icon: "x" as const,
              always: true,
              onSelect: () => pick(null),
            },
            {
              id: "add",
              title: t("projects.add"),
              detail: t("projects.addHint"),
              icon: "plus" as const,
              always: true,
              onSelect: add,
            },
          ]}
        />
      ) : null}
    </>
  );
}

/** In the Automations header: the project for every automation without its own. */
export function DefaultProject() {
  const t = useT();
  const q = useProjects();
  if (!q.data) return null;
  return (
    <ProjectButton
      value={q.data.defaultPath}
      label={t("projects.forAll")}
      onPick={(path) => api().projects.choose(path)}
    />
  );
}

/** On an automation's own screen: its project, or the shared one. */
export function AutomationProject({ automationId }: { readonly automationId: string }) {
  const t = useT();
  const q = useProjects();
  if (!q.data) return null;
  const own = q.data.byAutomation[automationId];
  const shared = nameOf(q.data, q.data.defaultPath);
  return (
    <ProjectButton
      ghost
      value={own === undefined ? q.data.defaultPath : own || null}
      label={t("projects.forOne")}
      extra={
        own !== undefined && shared
          ? [
              {
                id: "shared",
                title: t("projects.shared", { name: shared }),
                icon: "undo",
                always: true,
                onSelect: () => void api().projects.followDefault(automationId),
              },
            ]
          : []
      }
      onPick={(path) => api().projects.choose(path, automationId)}
    />
  );
}
