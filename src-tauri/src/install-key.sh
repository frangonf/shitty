set -eu
umask 077
cd "$HOME"
test ! -L .ssh
if [ ! -d .ssh ]; then mkdir .ssh; fi
cd .ssh
test "$(LC_ALL=C ls -nd . | awk '{print $3}')" = "$(id -u)"
chmod 700 .
mkdir .shitty-install-lock
trap 'rmdir .shitty-install-lock' 0
file=authorized_keys
test ! -L "$file"
if [ -e "$file" ]; then
  test -f "$file"
  test "$(LC_ALL=C ls -nd "$file" | awk '{print $2,$3}')" = "1 $(id -u)"
else
  (set -C; : > "$file")
fi
chmod 600 "$file"
key='__PUBLIC_LINE__'
# Respect restricted entries too. Never append an unrestricted duplicate.
if grep -q "[[:space:]]${key#* }" "$file"; then
  exit 0
else
  test "$?" -eq 1
fi
printf '\n%s\n' "$key" >> "$file"
