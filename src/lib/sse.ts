function dispatchChunk(chunk: string, onEvent: (event: string, data: any) => void) {
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of chunk.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length > 0) {
    const raw = dataLines.join('\n');
    try {
      onEvent(eventName, JSON.parse(raw));
    } catch {
      onEvent(eventName, { text: raw });
    }
  }
}

export async function consumeSSE(
  response: Response,
  onEvent: (event: string, data: any) => void
): Promise<void> {
  if (!response.body) {
    throw new Error('Flux de réponse indisponible.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
    }

    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      dispatchChunk(chunk, onEvent);
    }

    if (done) {
      // Flush any trailing SSE event even if the final \n\n delimiter was stripped
      if (buffer.trim()) {
        dispatchChunk(buffer, onEvent);
      }
      break;
    }
  }
}
