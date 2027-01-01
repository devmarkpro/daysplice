import { AI_PROVIDER_IDS, type AiProviderIdV1 } from "../../../contracts/index.ts";
import { agyAiProvider } from "./agy.ts";
import { claudeAiProvider } from "./claude.ts";
import { codexAiProvider } from "./codex.ts";
import { opencodeAiProvider } from "./opencode.ts";
import type { AiProvider } from "./types.ts";

export type {
  AiProvider,
  AiProviderInvocationInput,
  AiProviderParsedOutput,
} from "./types.ts";

export const AI_PROVIDER_REGISTRY: Readonly<Record<AiProviderIdV1, AiProvider>> = {
  claude: claudeAiProvider,
  codex: codexAiProvider,
  agy: agyAiProvider,
  opencode: opencodeAiProvider,
};

export function getAiProvider(id: AiProviderIdV1): AiProvider {
  return AI_PROVIDER_REGISTRY[id];
}

export function listAiProviders(): readonly AiProvider[] {
  return AI_PROVIDER_IDS.map((id) => AI_PROVIDER_REGISTRY[id]);
}
