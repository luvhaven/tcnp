#!/bin/zsh -il
# Double-click in Finder to try chat documents on this Mac (http://localhost:3100).
# Uses a practice database; nothing live is involved. Close the window to stop.
cd "${0:A:h}/.." || exit 1
if curl -s -o /dev/null -m 3 http://localhost:3100/login; then
  echo "It is already running."; open http://localhost:3100/chat; exit 0
fi
( for i in {1..90}; do curl -s -o /dev/null -f -m 60 http://localhost:3100/login && { open http://localhost:3100/chat; break }; sleep 2; done ) &
for attempt in 1 2 3; do
  node scripts/local-chat-test.mjs
  echo "It stopped. Trying again..."; sleep 2
done
echo 'It could not start. If "npm run dev" is open in another window, press Ctrl+C there, then double-click this file again.'
