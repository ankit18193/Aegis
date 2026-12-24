mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1c", "us-east-1a", "us-east-1b"] }
  }
}

run "network_and_images" {
  command = plan
  assert {
    condition     = keys(aws_subnet.private) == keys(aws_subnet.public) && length(aws_subnet.private) == 2 && alltrue([for subnet in aws_subnet.private : !subnet.map_public_ip_on_launch])
    error_message = "Each zone needs a private workload subnet and a public edge subnet."
  }
  assert {
    condition     = length(toset(concat(values(aws_subnet.private)[*].cidr_block, values(aws_subnet.public)[*].cidr_block))) == 4
    error_message = "The four /20 networks must be distinct."
  }
  assert {
    condition     = toset(keys(aws_ecr_repository.runtime)) == toset(["api", "worker"]) && alltrue([for repo in aws_ecr_repository.runtime : repo.image_tag_mutability == "IMMUTABLE" && repo.image_scanning_configuration[0].scan_on_push && !repo.force_delete])
    error_message = "Both runtime repositories must protect published tags and scan images."
  }
}

run "invalid_environment" {
  command = plan
  variables { environment = "../production" }
  expect_failures = [var.environment]
}
