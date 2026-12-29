UPDATE library_reset SET generation=$1, challenge=NULL, preview_version=NULL, expires=NULL
WHERE challenge=$1 AND preview_version=$2 AND expires>clock_timestamp()
