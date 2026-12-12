# @shittyui/potty

A private adapter for reading one explicitly retained Potty job. Install with
the matching `@shittyui/core`. Bring an authorized transcript lookup.

```ts
import { jobStatus, readJob } from "@shittyui/potty";

const output = await readJob(
  { transcript: (id) => workspace.transcript(id) },
  job,
);
const label = jobStatus(job);
```

Connection, listing, authorization, live terminals and session control all
belong to the host. A null result means no retained text is available.
An empty string is a valid result. A rejected request stays rejected. Never
treat the display label as a command. An output link contains just an opaque
job ID and a line number. The user must connect separately to the right project.
