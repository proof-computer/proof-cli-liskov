import { Flags, type Interfaces } from "@oclif/core";

import { runLiskovCapabilities } from "../../capabilities.js";
import { OrganizationScopedCommand } from "../../organization-context.js";

export default class LiskovCapabilities extends OrganizationScopedCommand {
  static description = "Print the manifest versions this CLI can validate and the versions, plan, and features the selected organization can use now.";
  static examples = [
    "<%= config.bin %> liskov capabilities",
    "<%= config.bin %> liskov capabilities --json",
    "<%= config.bin %> liskov capabilities --organization org-123 --json"
  ];
  static flags: Interfaces.FlagInput = {
    config: Flags.string({ description: "Path to the local Liskov session file." }),
    help: Flags.help({ char: "h" }),
    json: Flags.boolean({ description: "Emit machine-readable JSON." }),
    "slipway-url": Flags.string({ description: "Liskov service URL." })
  };
  static summary = "Print what this CLI and organization can author and use now.";

  async run(): Promise<void> {
    const { flags } = await this.parse(LiskovCapabilities);
    const code = await runLiskovCapabilities({
      config: flags.config as string | undefined,
      json: flags.json as boolean | undefined,
      slipwayUrl: flags["slipway-url"] as string | undefined
    }, {
      organization: flags.organization as string | undefined,
      stdout: (line) => this.log(line)
    });
    if (code !== 0) this.exit(code);
  }
}
