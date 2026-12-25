# Model providers

Choose one provider in the repository root `.env`, then restart the API and any Kafka workers. The API reads this file on startup. Keep credentials server-side and outside Git. No cloud credential is required to run Aegis locally.

## Local Hugging Face inference

Install [Ollama](https://ollama.com/) and start its local service. On a new machine, download a public [GGUF model from Hugging Face](https://huggingface.co/docs/hub/ollama).

```sh
ollama pull hf.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M
```

Set these values in `.env`.

```dotenv
AEGIS_MODEL_PROVIDER=huggingface-local
HF_LOCAL_MODEL=hf.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M
OLLAMA_PORT=11434
```

Aegis calls the Ollama server on 127.0.0.1 without an API key. Inference uses your hardware and has no hosted token charge. Try a short goal first. The small example model is intended for lightweight tasks. To change it, pull another compatible public GGUF and use the same `hf.co/owner/repo:quantization` name in the setting. In a container, loopback refers to the container or pod. Run Ollama alongside the service in the same network namespace for this mode.

## Optional hosted inference

| Provider setting                   | Required server variables | Model                                                                                                                              |
| ---------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `AEGIS_MODEL_PROVIDER=grok`        | `XAI_API_KEY`             | `XAI_MODEL` defaults to `grok-4.7`                                                                                                 |
| `AEGIS_MODEL_PROVIDER=huggingface` | `HF_TOKEN`, `HF_MODEL`    | Select a chat model supported by the [Hugging Face router](https://huggingface.co/docs/inference-providers/tasks/chat-completion). |

Check [Grok pricing](https://docs.x.ai/developers/models) and [Hugging Face billing](https://huggingface.co/docs/inference-providers/pricing) first. Hosted calls can incur charges. Use a Hugging Face token with inference permissions. Restrict API access before enabling hosted calls. Only the selected service receives the task goal and any dependency outputs. There is no automatic fallback, including on quota errors.

## Execution behavior

- `AEGIS_MODEL_PROVIDER=deterministic` preserves the scripted workflow for offline development. This is the default when unset and in the automated tests.
- In chat mode, a goal without explicit tasks becomes one task. The answer appears in the task output and run summary. For a custom task, set `input.mode` to `agent_runtime` and put the prompt in its description. Existing direct tool tasks keep their normal policy checks.
- Provider replies are treated as text, including JSON that resembles tool calls. Each chat task permits one model request and requests at most 1,024 generated tokens. The local deadline is 120 seconds and the hosted deadline is 60 seconds. An incomplete response fails the task.
- For Kubernetes, inject the provider settings and credentials into the API and worker pods through deployment configuration and Secrets. The disposable CI cluster stays deterministic.
