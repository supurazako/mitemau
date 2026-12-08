export async function setScreenActive(streamID: string, active: boolean): Promise<void> {
  const response = await fetch(`/api/streams/${streamID}/sources`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ screen: active }),
  });
  if (!response.ok) {
    throw new Error(`Could not update screen source (${response.status})`);
  }
}
