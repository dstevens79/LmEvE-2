#!/bin/bash
set -eu
exec php "$(dirname "$0")/catalog.php" sde "$@"
