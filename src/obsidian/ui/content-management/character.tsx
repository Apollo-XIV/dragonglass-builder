/**
 * Content Management at a character's scope: what tapping a character's `sources.5e` opens,
 * filling the tab. Sourcebooks and Patches have their own Edit screens; Sources is, for now, the
 * phase-1 sources panel.
 */

import type { ReactNode } from "react";
import { heldBySourcebook } from "../../../core/content/allow-list";
import type { CharacterStore } from "../../character-store";
import { blankSources } from "../../character-files";
import { SourcesPanel } from "../builder/sections/sources";
import { usePlugin } from "../context";
import { ContentManagement } from "./ContentManagement";
import { resetSection } from "./model";

export function CharacterContentManagement({ store }: { store: CharacterStore }): ReactNode {
  const { plugin } = usePlugin();
  const file = store.data.sources ?? blankSources();
  const name = store.data.sheet?.name ?? store.data.build?.name ?? store.folder.split("/").pop() ?? store.folder;
  return (
    <ContentManagement
      scope={{ character: store.folder }}
      subtitle={name}
      character={{
        file,
        name,
        reset: async (section) => {
          store.update("sources", resetSection(store.data.sources ?? blankSources(), section));
          await plugin.reloadSources();
        },
        write: (next) => store.update("sources", { ...(store.data.sources ?? blankSources()), ...next }),
        ...(store.index ? { usage: heldBySourcebook(store.index, store.data) } : {}),
      }}
      profileScope={() => ({ scope: "character", file: store.data.sources ?? blankSources(), vault: plugin.settings })}
      profileName={name}
      imported={file.importedProfile}
      renderEdit={() => <SourcesPanel store={store} />}
    />
  );
}
