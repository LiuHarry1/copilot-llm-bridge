#!/usr/bin/env node

import { defineCommand, runMain } from "citty"

import { auth } from "./auth"
import { checkUsage } from "./check-usage"
import { debug } from "./debug"
import { start } from "./start"

const main = defineCommand({
  meta: {
    name: "copilot-llm-bridge",
    description:
      "Use your GitHub Copilot models through OpenAI-compatible APIs and the Anthropic Messages API.",
  },
  subCommands: { auth, start, "check-usage": checkUsage, debug },
})

await runMain(main)
