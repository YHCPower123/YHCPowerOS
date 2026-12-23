from yhcpower_platform.catalog_source_issues import source_issues


def test_public_implementation_discrepancy_projects_a_traceable_warning() -> None:
    refs = [
        {"sourceId": "00000000-0000-4000-8000-000000000001", "sourceTypeCode": "OFFICIAL_PUBLICATION"},
        {"sourceId": "00000000-0000-4000-8000-000000000002", "sourceTypeCode": "PROJECT_GRID_VERIFICATION"},
        {"sourceId": "00000000-0000-4000-8000-000000000003", "sourceTypeCode": "USER_CONFIRMED_EFFECTIVE_DATE"},
        {"sourceId": "00000000-0000-4000-8000-000000000004", "sourceTypeCode": "PUBLIC_IMPLEMENTATION_DISCREPANCY"},
    ]

    assert source_issues(refs) == [{
        "severity": "WARNING",
        "code": "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF",
        "sourceId": "00000000-0000-4000-8000-000000000004",
    }]


def test_user_confirmed_date_alone_does_not_imply_public_discrepancy() -> None:
    refs = [{
        "sourceId": "00000000-0000-4000-8000-000000000003",
        "sourceTypeCode": "USER_CONFIRMED_EFFECTIVE_DATE",
    }]

    assert source_issues(refs) == []
