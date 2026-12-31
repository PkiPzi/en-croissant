import { Anchor, Button, Group, Loader, NativeSelect, Stack, Text } from "@mantine/core";
import { IconWorldSearch } from "@tabler/icons-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Color } from "chessops";
import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import useSWRImmutable from "swr/immutable";
import type { Search } from "../engine";
import type { LineStep } from "../guide";
import { askWeb } from "../web";
import classes from "./Trainer.module.css";

export const modelAtom = atomWithStorage("trainer-claude-model", "haiku");

export function ModelSelect() {
  const [model, setModel] = useAtom(modelAtom);
  return (
    <NativeSelect
      size="xs"
      aria-label="Claude model"
      w="6.5rem"
      style={{ flexShrink: 0 }}
      value={model}
      onChange={(e) => setModel(e.currentTarget.value)}
      data={[
        { value: "haiku", label: "Haiku" },
        { value: "sonnet", label: "Sonnet" },
        { value: "opus", label: "Opus" },
      ]}
    />
  );
}

export type WebQuestion = {
  startFen: string;
  steps: LineStep[];
  search: Search | null;
  /** The moves the lesson goes on with. */
  lesson?: string[];
};

/** What Claude finds on the web about a position the guide does not cover. */
export function WebCard({ question, color }: { question: WebQuestion; color: Color }) {
  const model = useAtomValue(modelAtom);
  const { startFen, steps, search, lesson } = question;
  const { data, error, isValidating, mutate } = useSWRImmutable(
    ["trainer-web", model, color, steps.at(-1)!.move.fenAfter, lesson?.[0]],
    () => askWeb(model, startFen, steps, color, search, lesson),
    { shouldRetryOnError: false },
  );

  return (
    <div className={classes.guideNote} aria-live="polite">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <IconWorldSearch size={18} />
            <Text fz="sm" fw={600}>
              {data?.name || "From the web"}
            </Text>
          </Group>
          <ModelSelect />
        </Group>

        {isValidating && !data ? (
          <Group gap="xs">
            <Loader size={14} />
            <Text fz="sm" c="dimmed">
              Claude is searching the web. This takes about 20 seconds, and you can keep playing.
            </Text>
          </Group>
        ) : error ? (
          <Group justify="space-between" wrap="nowrap">
            <Text fz="sm">
              The web search didn't work: {error instanceof Error ? error.message : String(error)}
            </Text>
            <Button size="xs" variant="default" onClick={() => mutate()}>
              Try again
            </Button>
          </Group>
        ) : null}

        {data && (
          <>
            {data.idea && <Text fz="sm">{data.idea}</Text>}
            {data.plan.length > 0 && (
              <ul className={classes.plan}>
                {data.plan.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {data.trap && (
              <Text fz="sm">
                <Text span inherit fw={600}>
                  Trap:
                </Text>{" "}
                {data.trap}
              </Text>
            )}
            {data.sources.length > 0 && (
              <Group gap="xs">
                {data.sources.map(({ title, url }) => (
                  <Anchor key={url} component="button" fz="xs" onClick={() => openUrl(url)}>
                    {title}
                  </Anchor>
                ))}
              </Group>
            )}
          </>
        )}
      </Stack>
    </div>
  );
}
