UPDATE notes SET title=$3,markdown=$4,updated_at=$5,revision=revision+1,tags=$6,template=$7
WHERE project=$1 AND id=$2
