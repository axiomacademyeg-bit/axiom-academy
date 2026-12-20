#!/bin/bash
# Stops only what up.sh started.
LAB=/tmp/axiom-lab
[ -f $LAB/pids ] && xargs kill <$LAB/pids 2>/dev/null
LC_ALL=C pg_ctl -D $LAB/db -m fast stop >/dev/null 2>&1
rm -f $LAB/pids; echo stopped
