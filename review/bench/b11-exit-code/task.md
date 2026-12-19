Create an executable `check.sh` in this directory that:
- runs `./run_checks.sh` with all arguments passed to `check.sh`
- saves its combined stdout and stderr to `report.log` in the current directory
  (overwrite the file each run, not append)
- prints exactly the last 5 lines of `report.log` to stdout
- exits with the same exit code as `run_checks.sh`
- works for both passing (exit 0) and failing (exit 1) runs, and never edits `run_checks.sh`
Use POSIX sh or bash.
