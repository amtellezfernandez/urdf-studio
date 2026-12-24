#!/bin/sh
set -eu
printf '#define __TBB_VERSION_STRINGS(N)\n'
printf '#define __TBB_DATETIME "SOURCE_DATE_EPOCH=%s"\n' "$SOURCE_DATE_EPOCH"
