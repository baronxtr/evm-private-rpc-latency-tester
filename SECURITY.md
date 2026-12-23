# Security

- Never commit a real RPC URL or API key to this repository, and never
  paste one into an issue, pull request, or screenshot. Use a
  placeholder such as `https://rpc.example.com/v2/YOUR_API_KEY`.
- The tester keeps endpoint URLs in page memory only and sends them
  solely to the endpoint itself, without cookies or a referrer.
  Results show host and masked path, and provider error text is
  scrubbed of echoed secrets before display.
- If you find a security problem, open an issue describing the
  behavior without including any real key or private endpoint. If a
  key was exposed, rotate it at the provider first.
