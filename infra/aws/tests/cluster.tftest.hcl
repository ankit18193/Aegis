mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b"] }
  }
}

run "private_cluster" {
  command = plan
  assert {
    condition     = aws_eks_cluster.aegis.vpc_config[0].endpoint_private_access && !aws_eks_cluster.aegis.vpc_config[0].endpoint_public_access
    error_message = "The cluster endpoint must be private by default."
  }
  assert {
    condition     = aws_eks_cluster.aegis.compute_config[0].enabled && aws_eks_cluster.aegis.storage_config[0].block_storage[0].enabled && aws_eks_cluster.aegis.kubernetes_network_config[0].elastic_load_balancing[0].enabled
    error_message = "EKS Auto Mode needs managed compute, storage and networking."
  }
  assert {
    condition     = toset(keys(aws_iam_role_policy_attachment.node)) == toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
    error_message = "Nodes should only receive minimal node and image pull permissions."
  }
}

run "single_operator" {
  command = plan
  variables { operator_ipv4 = "192.0.2.4" }
  assert {
    condition     = aws_eks_cluster.aegis.vpc_config[0].endpoint_public_access && one(aws_eks_cluster.aegis.vpc_config[0].public_access_cidrs) == "192.0.2.4/32"
    error_message = "Only the supplied operator address may reach the public endpoint."
  }
}

run "reject_open_network" {
  command = plan
  variables { operator_ipv4 = "0.0.0.0/0" }
  expect_failures = [var.operator_ipv4]
}
