# Copilot API Proxy

> [!WARNING]
> This is a reverse-engineered proxy of GitHub Copilot API. It is not supported by GitHub, and may break unexpectedly. Use at your own risk.

> [!WARNING]
> **GitHub Security Notice:**  
> Excessive automated or scripted use of Copilot (including rapid or bulk requests, such as via automated tools) may trigger GitHub's abuse-detection systems.  
> You may receive a warning from GitHub Security, and further anomalous activity could result in temporary suspension of your Copilot access.
>
> GitHub prohibits use of their servers for excessive automated bulk activity or any activity that places undue burden on their infrastructure.
>
> Please review:
>
> - [GitHub Acceptable Use Policies](https://docs.github.com/site-policy/acceptable-use-policies/github-acceptable-use-policies#4-spam-and-inauthentic-activity-on-github)
> - [GitHub Copilot Terms](https://docs.github.com/site-policy/github-terms/github-terms-for-additional-products-and-features#github-copilot)
>
> Use this proxy responsibly to avoid account restrictions.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/E1E519XS7W)

---

**Note:** If you are using [opencode](https://github.com/sst/opencode), you do not need this project. Opencode supports GitHub Copilot provider out of the box.

---

## Project Overview

A reverse-engineered proxy for the GitHub Copilot API that exposes it as an OpenAI and Anthropic compatible service. This allows you to use GitHub Copilot with any tool that supports the OpenAI Chat Completions API or the Anthropic Messages API, including to power [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview).

## Features

- **OpenAI & Anthropic Compatibility**: Exposes GitHub Copilot as an OpenAI-compatible API (chat completions, models, images, embeddings, responses) and Anthropic-compatible `POST /v1/messages`.
- **Interactive API docs**: When the server is running, open **`/docs`** (Swagger UI) or **`/openapi.json`** for the bundled OpenAPI description.
- **Claude Code Integration**: Easily configure and launch [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview) to use Copilot as its backend with a simple command-line flag (`--claude-code`).
- **Usage viewer**: A separate static page (linked when you start the server) charts Copilot quota/usage from your local `GET /usage` endpoint.
- **Rate Limit Control**: Manage API usage with rate-limiting options (`--rate-limit`) and a waiting mechanism (`--wait`) to prevent errors from rapid requests.
- **Manual Request Approval**: Manually approve or deny each API request for fine-grained control over usage (`--manual`).
- **Token Visibility**: Option to display GitHub and Copilot tokens during authentication and refresh for debugging (`--show-token`).
- **Flexible Authentication**: Authenticate interactively or provide a GitHub token directly, suitable for CI/CD environments.
- **Support for Different Account Types**: Works with individual, business, and enterprise GitHub Copilot plans.

## Demo

https://github.com/user-attachments/assets/7654b383-669d-4eb9-b23c-06d7aefee8c5

## Prerequisites

- Bun (>= 1.2.x)
- GitHub account with Copilot subscription (individual, business, or enterprise)

## Installation

To install dependencies, run:

```sh
bun install
```

## Using with Docker

Build image

```sh
docker build -t copilot-api .
```

Run the container

```sh
# Create a directory on your host to persist the GitHub token and related data
mkdir -p ./copilot-data

# Run the container with a bind mount to persist the token
# This ensures your authentication survives container restarts

docker run -p 4141:4141 -v $(pwd)/copilot-data:/root/.local/share/copilot-api copilot-api
```

> **Note:**
> The GitHub token and related data will be stored in `copilot-data` on your host. This is mapped to `/root/.local/share/copilot-api` inside the container, ensuring persistence across restarts.

### Docker with Environment Variables

You can pass the GitHub token directly to the container using environment variables:

```sh
# Build image (no token required at build time)
docker build -t copilot-api .

# Run with GitHub token (read by entrypoint at container start)
docker run -p 4141:4141 -e GH_TOKEN=your_github_token_here copilot-api

# Run with additional options
docker run -p 4141:4141 -e GH_TOKEN=your_token copilot-api start --verbose --port 4141
```

### Docker Compose Example

```yaml
version: "3.8"
services:
  copilot-api:
    build: .
    ports:
      - "4141:4141"
    environment:
      - GH_TOKEN=your_github_token_here
    restart: unless-stopped
```

The Docker image includes:

- Multi-stage build for a smaller runtime image
- A `HEALTHCHECK` that probes `GET /` on port 4141
- Pinned Bun base image tags in the Dockerfile for reproducible builds

## Using with npx

You can run the project directly using npx:

```sh
npx copilot-api@latest start
```

With options:

```sh
npx copilot-api@latest start --port 8080
```

For authentication only:

```sh
npx copilot-api@latest auth
```

## Command Structure

Copilot API now uses a subcommand structure with these main commands:

- `start`: Start the Copilot API server. This command will also handle authentication if needed.
- `auth`: Run GitHub authentication flow without starting the server. This is typically used if you need to generate a token for use with the `--github-token` option, especially in non-interactive environments.
- `check-usage`: Show your current GitHub Copilot usage and quota information directly in the terminal (no server required).
- `debug`: Display diagnostic information including version, runtime details, file paths, and authentication status. Useful for troubleshooting and support.

## Command Line Options

### Start Command Options

The following command line options are available for the `start` command:

| Option         | Description                                                                   | Default    | Alias |
| -------------- | ----------------------------------------------------------------------------- | ---------- | ----- |
| --port         | Port to listen on                                                             | 4141       | -p    |
| --verbose      | Enable verbose logging                                                        | false      | -v    |
| --account-type | Account type to use (individual, business, enterprise)                        | individual | -a    |
| --manual       | Enable manual request approval                                                | false      | none  |
| --rate-limit   | Rate limit in seconds between requests                                        | none       | -r    |
| --wait         | Wait instead of error when rate limit is hit                                  | false      | -w    |
| --github-token | Provide GitHub token directly (must be generated using the `auth` subcommand) | none       | -g    |
| --claude-code  | Generate a command to launch Claude Code with Copilot API config              | false      | -c    |
| --show-token   | Show GitHub and Copilot tokens on fetch and refresh                           | false      | none  |
| --proxy-env    | Initialize proxy from environment variables                                   | false      | none  |

### Auth Command Options

| Option       | Description               | Default | Alias |
| ------------ | ------------------------- | ------- | ----- |
| --verbose    | Enable verbose logging    | false   | -v    |
| --show-token | Show GitHub token on auth | false   | none  |

### Debug Command Options

| Option | Description               | Default | Alias |
| ------ | ------------------------- | ------- | ----- |
| --json | Output debug info as JSON | false   | none  |

## API Endpoints

The server exposes OpenAI-compatible routes (with or without the `/v1` prefix for most of them), Anthropic-compatible chat routes, and a usage JSON endpoint.

For the same OpenAI-style handlers, these paths are equivalent (pick one style your client expects):

- `POST /chat/completions` and `POST /v1/chat/completions`
- `GET /models` and `GET /v1/models`
- `GET /models/{id}` and `GET /v1/models/{id}`
- `POST /images/generations` and `POST /v1/images/generations`
- `POST /images/edits` and `POST /v1/images/edits`
- `POST /embeddings` and `POST /v1/embeddings`
- `POST /responses` and `POST /v1/responses`

### OpenAI compatible endpoints

| Endpoint                    | Method | Description                                               |
| --------------------------- | ------ | --------------------------------------------------------- |
| `POST /v1/chat/completions` | `POST` | Creates a model response for the given chat conversation. |
| `GET /v1/models`            | `GET`  | Lists the currently available models.                     |
| `GET /v1/models/{id}`       | `GET`  | Returns the cached Copilot catalog entry for one model.   |
| `POST /v1/images/generations` | `POST` | Generates a Base64 image from a JSON prompt.            |
| `POST /v1/images/edits`     | `POST` | Edits one or combines two PNG uploads (multipart).        |
| `POST /v1/embeddings`       | `POST` | Creates embedding vectors for the given input text.       |
| `POST /v1/responses`        | `POST` | OpenAI Responses API–compatible endpoint (streaming supported). |

To inspect a model without running inference, use its ID from the list:

```sh
curl -sS http://localhost:4141/v1/models/gpt-image-2.5-flare
```

The detail response preserves Copilot's catalog fields. It derives `capabilities.supports.image_generation` and `image_editing` from `supported_endpoints` when advertised. Missing fields mean unknown. An ID absent from the cache returns HTTP 404 (`model_not_found`).

### Text embeddings

Use `POST /v1/embeddings` or `POST /embeddings` with an exact model ID whose `capabilities.type` is `embeddings`. Unknown or non-embedding models now return HTTP 400 instead of falling back to another model. For an existing vector index, confirm which model actually produced the stored vectors before upgrading.

```sh
curl --fail-with-body -sS http://localhost:4141/v1/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"model":"text-embedding-3-small","input":["忘记密码怎么办？","如何重置登录密码？"],"dimensions":512,"encoding_format":"float"}' \
  | jq '{model, usage, dimensions: [.data[].embedding | length]}'
```

With the OpenAI Python SDK:

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:4141/v1", api_key="dummy", max_retries=0)
result = client.embeddings.create(
    model="text-embedding-3-small",
    input=["How do I reset my password?", "I forgot my login credentials."],
    dimensions=512,
    encoding_format="float",
)
vectors = [item.embedding for item in result.data]
assert len(vectors) == 2 and all(len(v) == 512 for v in vectors)
```

- `input` accepts a non-blank string or a batch of up to 512 non-blank strings, subject to any smaller `capabilities.limits.max_inputs`. Token ID arrays are not supported.
- `dimensions` is optional. The proxy accepts integers from 1 to 1536, subject to upstream support. All three tested Copilot models (`text-embedding-3-small`, `text-embedding-3-small-inference`, `text-embedding-ada-002`) returned 1536 dimensions by default and 512 when requested. Availability depends on the account.
- When Copilot omits `model`, the response reports the requested catalog ID, not a verified backend identity. In a small direct comparison, all three IDs returned identical vectors for the same inputs. Do not assume that different IDs guarantee different backends or that their vectors will always be interchangeable.
- `encoding_format` defaults to `float` (JSON numbers). For `base64`, the proxy encodes Copilot's floats as little-endian float32 bytes. The response includes `model`, `object`, `usage` and one indexed vector per input, in input order. Unexpected vector dimensions, missing rows or conflicting model IDs return HTTP 502.
- Set `EMBEDDING_TIMEOUT_MS` to change the upstream timeout (default `60000`). The proxy respects manual approval, rate limiting and client cancellation. It does not retry inference automatically.
- Use the same model and dimensions for indexing and querying. When changing either, rebuild the index rather than mixing vector spaces.

### Images

Use the Images API, not Chat Completions or Responses. Choose a `model` whose `supported_endpoints` includes the requested `/v1/images/...` path. The proxy never substitutes another model. [Copilot bills images separately](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/image-generation); account and organization policies apply.

```sh
curl --fail-with-body -sS http://localhost:4141/v1/images/generations \
  -H 'Content-Type: application/json' \
  -d '{"model":"gpt-image-2.5-flare","prompt":"A minimalist blue and purple wing logo","size":"1024x1024","quality":"high","background":"transparent","output_format":"png","n":1}' \
  | jq -er '.data[0].b64_json' | base64 --decode > wing.png

curl --fail-with-body -sS http://localhost:4141/v1/images/edits \
  -F model=gpt-image-2.5-flare -F 'prompt=Change the wings to teal' \
  -F 'image=@wing.png' -F output_format=png \
  | jq -er '.data[0].b64_json' | base64 --decode > teal.png
```

With the OpenAI Python SDK:

```python
from base64 import b64decode
from pathlib import Path
from openai import OpenAI

client = OpenAI(base_url="http://localhost:4141/v1", api_key="dummy",
                max_retries=0, timeout=200)
model = "gpt-image-2.5-flare"
image = client.images.generate(model=model, prompt="A blue wing logo", output_format="png")
Path("wing.png").write_bytes(b64decode(image.data[0].b64_json))
edited = client.images.edit(model=model, image=Path("wing.png"),
                            prompt="Make the wing teal", output_format="png")
Path("teal.png").write_bytes(b64decode(edited.data[0].b64_json))
```

- `model` and `prompt` are required. Generation accepts JSON up to 256 KiB. Edits require `multipart/form-data` with `image` or repeated `image[]` fields (1–2 PNGs, 10 MiB each, 21 MiB total request).
- Verified options: `size` = `1024x1024`, `1280x720` or `1536x1024`; `quality` = `low`, `medium` or `high`; `output_format` = `png` or `jpeg`; `background` = `opaque` or `transparent` (PNG only); `n` = `1`. Omit optional parameters for upstream defaults.
- `transparent` requests alpha output, not a guaranteed cutout. Check the returned PNG's alpha channel if your application requires fully transparent pixels.
- Responses include `created` and `data[0].b64_json`. No `response_format` parameter is needed. `stream: true`, masks, URL output and other unsupported options return an OpenAI-style error.
- `IMAGE_TIMEOUT_MS` sets the upstream timeout (default `180000`, also configurable with Docker `-e IMAGE_TIMEOUT_MS=180000`). Client disconnects abort the upstream request. The proxy never retries image requests; cancellation or a timeout does not guarantee a refund.

### Anthropic compatible endpoints

| Endpoint                         | Method | Description                                                  |
| -------------------------------- | ------ | ------------------------------------------------------------ |
| `POST /v1/messages`              | `POST` | Creates a model response for a given conversation.           |
| `POST /v1/messages/count_tokens` | `POST` | Calculates the number of tokens for a given set of messages. |

### Documentation & health

| Endpoint            | Method | Description                                   |
| ------------------- | ------ | --------------------------------------------- |
| `GET /`             | `GET`  | Plain-text health check (`Server running`).   |
| `GET /docs`         | `GET`  | Swagger UI (interactive API documentation).   |
| `GET /openapi.json` | `GET`  | OpenAPI 3.0 JSON for Swagger UI and tooling. |

### Copilot usage (JSON)

| Endpoint     | Method | Description                                                               |
| ------------ | ------ | ------------------------------------------------------------------------- |
| `GET /usage` | `GET`  | Copilot usage and quota JSON (same payload the external usage viewer uses). |

## Example Usage

Using with npx:

```sh
# Basic usage with start command
npx copilot-api@latest start

# Run on custom port with verbose logging
npx copilot-api@latest start --port 8080 --verbose

# Use with a business plan GitHub account
npx copilot-api@latest start --account-type business

# Use with an enterprise plan GitHub account
npx copilot-api@latest start --account-type enterprise

# Enable manual approval for each request
npx copilot-api@latest start --manual

# Set rate limit to 30 seconds between requests
npx copilot-api@latest start --rate-limit 30

# Wait instead of error when rate limit is hit
npx copilot-api@latest start --rate-limit 30 --wait

# Provide GitHub token directly
npx copilot-api@latest start --github-token ghp_YOUR_TOKEN_HERE

# Run only the auth flow
npx copilot-api@latest auth

# Run auth flow with verbose logging
npx copilot-api@latest auth --verbose

# Show your Copilot usage/quota in the terminal (no server needed)
npx copilot-api@latest check-usage

# Display debug information for troubleshooting
npx copilot-api@latest debug

# Display debug information in JSON format
npx copilot-api@latest debug --json

# Initialize proxy from environment variables (HTTP_PROXY, HTTPS_PROXY, etc.)
npx copilot-api@latest start --proxy-env
```

## Using the Usage Viewer

After starting the server, a URL to the Copilot Usage Dashboard will be displayed in your console. This dashboard is a web interface for monitoring your API usage.

1.  Start the server. For example, using npx:
    ```sh
    npx copilot-api@latest start
    ```
2.  The server will print a URL to the usage viewer in the console. Open it in your browser; it looks like:
    `https://ericc-ch.github.io/copilot-api?endpoint=http://localhost:4141/usage`

The dashboard provides a user-friendly interface to view your Copilot usage data:

- **API Endpoint URL**: The dashboard is pre-configured to fetch data from your local server endpoint via the URL query parameter. You can change this URL to point to any other compatible API endpoint.
- **Fetch Data**: Click the "Fetch" button to load or refresh the usage data. The dashboard will automatically fetch data on load.
- **Usage Quotas**: View a summary of your usage quotas for different services like Chat and Completions, displayed with progress bars for a quick overview.
- **Detailed Information**: See the full JSON response from the API for a detailed breakdown of all available usage statistics.
- **URL-based Configuration**: You can also specify the API endpoint directly in the URL using a query parameter. This is useful for bookmarks or sharing links. For example:
  `https://ericc-ch.github.io/copilot-api?endpoint=http://your-api-server/usage`

## Using with Claude Code

This proxy can be used to power [Claude Code](https://docs.anthropic.com/en/claude-code), an experimental conversational AI assistant for developers from Anthropic.

There are two ways to configure Claude Code to use this proxy:

### Interactive Setup with `--claude-code` flag

To get started, run the `start` command with the `--claude-code` flag:

```sh
npx copilot-api@latest start --claude-code
```

You will be prompted to select a primary model and a "small, fast" model for background tasks. After selecting the models, a command will be copied to your clipboard. This command sets the necessary environment variables for Claude Code to use the proxy.

Paste and run this command in a new terminal to launch Claude Code.

### Manual Configuration with `settings.json`

Alternatively, you can configure Claude Code by creating a `.claude/settings.json` file in your project's root directory. This file should contain the environment variables needed by Claude Code. This way you don't need to run the interactive setup every time.

Here is an example `.claude/settings.json` file:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://localhost:4141",
    "ANTHROPIC_AUTH_TOKEN": "dummy",
    "ANTHROPIC_MODEL": "gpt-4.1",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "gpt-4.1",
    "ANTHROPIC_SMALL_FAST_MODEL": "gpt-4.1",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "gpt-4.1",
    "DISABLE_NON_ESSENTIAL_MODEL_CALLS": "1",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"
  },
  "permissions": {
    "deny": [
      "WebSearch"
    ]
  }
}
```

You can find more options here: [Claude Code settings](https://docs.anthropic.com/en/docs/claude-code/settings#environment-variables)

You can also read more about IDE integration here: [Add Claude Code to your IDE](https://docs.anthropic.com/en/docs/claude-code/ide-integrations)

## Running from Source

The project can be run from source in several ways:

### Development Mode

```sh
bun run dev
```

### Production Mode

```sh
bun run start
```

## Usage Tips

- To avoid hitting GitHub Copilot's rate limits, you can use the following flags:
  - `--manual`: Enables manual approval for each request, giving you full control over when requests are sent.
  - `--rate-limit <seconds>`: Enforces a minimum time interval between requests. For example, `copilot-api start --rate-limit 30` will ensure there's at least a 30-second gap between requests.
  - `--wait`: Use this with `--rate-limit`. It makes the server wait for the cooldown period to end instead of rejecting the request with an error. This is useful for clients that don't automatically retry on rate limit errors.
- If you have a GitHub business or enterprise plan account with Copilot, use the `--account-type` flag (e.g., `--account-type business`). See the [official documentation](https://docs.github.com/en/enterprise-cloud@latest/copilot/managing-copilot/managing-github-copilot-in-your-organization/managing-access-to-github-copilot-in-your-organization/managing-github-copilot-access-to-your-organizations-network#configuring-copilot-subscription-based-network-routing-for-your-enterprise-or-organization) for more details.
