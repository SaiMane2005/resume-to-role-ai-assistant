#!/bin/sh
# npm start runs one server command. Replace the shell so npm can signal Node.
if [ "$#" -eq 2 ] && [ "$1" = "-c" ]; then
    exec /bin/sh -c "exec $2"
fi
exec /bin/sh "$@"
