from app.identity_extraction import IdentityProposal, proposal_to_form_fields


def test_proposal_to_form_fields_maps_passport() -> None:
    proposal = IdentityProposal(
        given_names="AVERY JANE",
        surname="ENGINEER",
        full_name="AVERY JANE ENGINEER",
        date_of_birth="1990-04-12",
        nationality="BRITISH CITIZEN",
        nationality_code="GB",
        document_number="P1234567",
        expiry_date="2030-01-15",
        sex="F",
        place_of_birth="LONDON",
    )
    mapped = proposal_to_form_fields(proposal, "PASSPORT")
    assert mapped["legal_first_name"] == "AVERY JANE"
    assert mapped["legal_last_name"] == "ENGINEER"
    assert mapped["passport_number"] == "P1234567"
    assert mapped["passport_expiry_date"] == "2030-01-15"
    assert mapped["country"] == "GB"
    assert mapped["date_of_birth"] == "1990-04-12"
    assert mapped["nationality"] == "BRITISH CITIZEN"


def test_proposal_to_form_fields_maps_visa() -> None:
    proposal = IdentityProposal(
        visa_type="Skilled Worker",
        expiry_date="2028-06-01",
        document_number="V-998877",
        issuing_country="GB",
    )
    mapped = proposal_to_form_fields(proposal, "VISA")
    assert mapped["visa_status"] == "Skilled Worker"
    assert mapped["visa_expiry_date"] == "2028-06-01"
    assert mapped["country"] == "GB"
    assert mapped["visa_document_number"] == "V-998877"
