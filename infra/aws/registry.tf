resource "aws_ecr_repository" "runtime" {
  for_each             = toset(["api", "worker"])
  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false
  image_scanning_configuration {
    scan_on_push = true
  }
}

output "repositories" {
  value = { for key, repo in aws_ecr_repository.runtime : key => repo.repository_url }
}
