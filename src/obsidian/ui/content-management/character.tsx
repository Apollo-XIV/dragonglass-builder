/**
 * Content Management at a character's scope: what tapping a character's `sources.5e` opens,
 * filling the tab. Each section's Edit screen is, for now, the phase-1 sources panel.
 */

import type { ReactNode } from "react";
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
      }}
      profileScope={() => ({ scope: "character", file: store.data.sources ?? blankSources(), vault: plugin.settings })}
      profileName={name}
      imported={file.importedProfile}
      renderEdit={() => <SourcesPanel store={store} />}
    />
  );
}
