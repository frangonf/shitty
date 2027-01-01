# Terminal sessions

The native registry assigns a fresh ID and a Ghostty actor to each terminal.
A session driver starts its environment, exchanges bytes and resize events
with the actor, and responds to cancellation. The registry publishes the
connecting and disconnected states, reports startup and runtime errors,
closes the actor and removes the ID. The frontend sends input through the
same per-session queue when switching between terminals.

SSH and Mosh use the remote driver. Host verification precedes credentials
for both. Forwarding, key provisioning, workspace termination, Pi and Potty
need a live authenticated SSH connection. A terminal ID alone grants none
of these capabilities. Mosh releases SSH after its bootstrap.
