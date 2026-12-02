# @jkin8010/canvasforge-editor

An engine-agnostic, headless-first image editor core: React workspace + Rust/WASM pixel pipeline.

`@jkin8010/canvasforge-editor` keeps all editing state in a serializable canonical document and puts the render
engine behind an adapter boundary. Hosts — including AI agents — operate on typed contracts without
touching engine objects or raw pixel bytes.

> 中文: [README.zh-CN.md](README.zh-CN.md)

![Editor workspace example](docs/assets/editor-workspace-example.png)

The image above is a workspace UI example for showing layout and tool chrome. It is not a performance benchmark or proof of a specific host integration.

## What it gives you

- **The canonical document is the single source of truth.** `EditorDocument` is the persisted fact;
  the render engine is only a projection of it.
- **Engine adapters.** Leafer is the default interactive engine and the only maintained path today;
  the engine is chosen when an Editor Session starts.
- **React workspace.** Layout, layers, properties, selection, docking and themes ship as components
  instead of a shell you have to fork.
- **Rust/WASM processor.** Mask and edge refinement, chroma key, guided matting and desaturation run as
  WASM, with algorithms that can be reused outside the browser.
- **Typed agent bridge.** A versioned wire contract, request validation, and a Capability Registry that
  only advertises operations the current document state actually supports.
- **One definition per action.** Menus, shortcuts and host extensions read the same `ActionDescriptor`
  table: a disabled entry must explain itself, duplicate registration fails atomically, and a host can
  swap in its own registry or hide the menu bar.

## Install

```bash
pnpm add @jkin8010/canvasforge-editor
```

React and React DOM are peer dependencies (`>=18.3 <20`) supplied by the host.
Building and tooling require Node.js 20+.

Releases follow npm's `latest` dist-tag, so the command above installs the newest build even while the
version still carries a `-alpha` suffix. Pin an exact version when you need reproducibility:

```bash
pnpm add @jkin8010/canvasforge-editor@0.4.0-alpha
```

## Quick start

```tsx
import { EditorWorkspace } from '@jkin8010/canvasforge-editor/react'
import '@jkin8010/canvasforge-editor/react/styles.css'
import { createLeaferEngine } from '@jkin8010/canvasforge-editor/engine-leafer'
import { createEmptyDocument } from '@jkin8010/canvasforge-editor/core'

const document = createEmptyDocument({
  id: 'document-1',
  name: 'Untitled-1',
  width: 1280,
  height: 720,
  background: '#ffffff',
})

export function App() {
  return <EditorWorkspace engine={createLeaferEngine()} document={document} />
}
```

You can also consume a fixed Git tag or commit without any private registry:

```bash
pnpm add github:jkin8010/canvasforge-editor#v0.4.0-alpha
```

## Entry points

| Entry | Purpose |
| --- | --- |
| `@jkin8010/canvasforge-editor` | Root barrel |
| `@jkin8010/canvasforge-editor/core` | Canonical document, commands, plugin tokens |
| `@jkin8010/canvasforge-editor/engine` | Engine contract and shared contract test suite |
| `@jkin8010/canvasforge-editor/engine-leafer` | Leafer adapter |
| `@jkin8010/canvasforge-editor/react` | React workspace and panels |
| `@jkin8010/canvasforge-editor/react/plugins` | Host plugin entry for React hosts |
| `@jkin8010/canvasforge-editor/processor` | Rust/WASM processor facade |
| `@jkin8010/canvasforge-editor/testing` | Test doubles and fixtures |
| `@jkin8010/canvasforge-editor/mcp` | MCP server wiring (used by `bin/editor-mcp.mjs`) |

## Architectural constraints

1. `EditorDocument` is the persisted fact; engines are projections.
2. Core, React, plugins and hosts must not touch native engine objects.
3. Persistence, assets, AI providers, telemetry and authentication are only reachable through host plugins.
4. Async results carry the source revision they were computed from; stale results are never written back.
5. Decisions land in a spec or an ADR, never only in a scratch note.

See the [architecture documentation](docs/04-editor-architecture/README.md) and the [ADRs](docs/adr/README.md).

## MCP server

The package can run as a standard MCP server so any MCP client can open, modify and save projects
**without a browser**.

```bash
pnpm build
node bin/editor-mcp.mjs --workspace ./my-project              # proposal (default, read-only + in-memory edits)
node bin/editor-mcp.mjs --workspace ./my-project --mode direct # allow writing back to the workspace
```

Client configuration:

```json
{
  "mcpServers": {
    "canvasforge-editor": {
      "command": "node",
      "args": ["/absolute/path/to/canvasforge-editor/bin/editor-mcp.mjs", "--workspace", "/absolute/path/to/project"]
    }
  }
}
```

It exposes six tools (open / context / list layers / add layer / modify layer / save). Every write is
guarded by `expectedRevision`, and every path goes through a workspace guard that rejects escapes and
symlink tricks. See [docs/mcp.md](docs/mcp.md).

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm playground:dev
pnpm test:e2e
```

Node.js 20.19+ and pnpm are required. Rust/WASM artifacts are generated into
`experiments/rust-wasm-image-processor/generated/` (`pnpm wasm:build`) and must exist before packing.
The public boundary is enforced by `pnpm publiccheck`, which CI runs as well.

## Docs

- [Docs index](docs/README.md)
- [Architecture](docs/04-editor-architecture/README.md)
- [Interaction model](docs/03-interaction/README.md)
- [Information architecture](docs/02-information-architecture/README.md)
- [ADR index](docs/adr/README.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
Please report security issues through [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE). Third-party components and assets are listed in [NOTICE](NOTICE).